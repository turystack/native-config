import { expect, it } from 'vitest'

import { CONFIG, temporaryRoot, write } from './__fixtures__/project.js'
import { appOf, defineNativeConfig, type NativeConfig } from './config.js'
import { loadConfig, validateConfig } from './load-config.js'

it('loads the config, whose folder is the project’s root', async () => {
	const root = temporaryRoot()

	write(
		root,
		'other/native.config.ts',
		`export default ${JSON.stringify(CONFIG)} satisfies object\n`,
	)

	const loaded = await loadConfig(root, 'other/native.config.ts')

	expect(loaded.root).toBe(`${root}/other`)
	expect(loaded.config.version).toBe('1.2.0')
	await expect(loadConfig(root)).rejects.toThrow('create it, or pass --config')
})

const app = (more: object) => ({
	apps: {
		customer: {
			...CONFIG.apps.customer,
			...more,
		},
	},
})

it.each<
	[
		object,
		string,
	]
>([
	[
		{
			apps: {},
		},
		'apps lists no app',
	],
	[
		{
			apps: {
				'../x': CONFIG.apps.customer,
			},
		},
		'its folder in apps/',
	],
	[
		app({
			identifier: 'acme',
		}),
		'reverse DNS',
	],
	[
		app({
			ios: {
				name: 'Customer App',
			},
		}),
		'a Swift name',
	],
	[
		{
			ios: {
				team: 'ABCDE12345',
			},
		},
		'its team and its packages',
	],
	[
		{
			android: undefined,
		},
		'the folder of its Gradle build',
	],
	[
		{
			languages: [],
		},
		'lists no language',
	],
	[
		{
			version: '1.2',
		},
		'<major>.<minor>.<patch>',
	],
	[
		{
			settingsPrefix: 'ACME-',
		},
		'settingsPrefix is a word',
	],
])('refuses %j before Xcode or Gradle would', (more, message) => {
	expect(() =>
		validateConfig(
			{
				...CONFIG,
				...more,
			},
			'native.config.ts',
		),
	).toThrow(message)
})

it('refuses a file with no config, and an app the config does not have', () => {
	expect(() => validateConfig(undefined, 'native.config.ts')).toThrow(
		'must export default defineNativeConfig',
	)
	expect(defineNativeConfig(CONFIG)).toBe(CONFIG)
	expect(() => appOf(CONFIG as NativeConfig, 'nobody')).toThrow(
		'has no app nobody',
	)
})
