import { expect, it } from 'vitest'

import { CONFIG } from './__fixtures__/project.js'
import { readCommandLine, readOptions } from './options.js'

const read = (line: string, config = CONFIG) =>
	readOptions(config, readCommandLine(line.split(' ').filter(Boolean)))

it('reads a command, its target and the defaults', () => {
	expect(read('build --app customer --platform ios --environment prd')).toEqual(
		{
			api: 'development',
			buildNumber: 1,
			command: 'build',
			device: undefined,
			format: 'aab',
			target: {
				app: 'customer',
				environment: 'prd',
				platform: 'ios',
			},
		},
	)
	expect(read('generate').target).toBeUndefined()
	expect(
		read('test --app store --platform ios --device SIMULATOR').target
			?.environment,
	).toBe('local')
})

it('takes the environments and the APIs the project declares', () => {
	const config = {
		...CONFIG,
		apis: {
			e2e: {
				port: 1,
			},
		},
		environments: [
			'local',
			'stg',
		],
	}

	expect(read('gateway --api e2e', config).api).toBe('e2e')
	expect(() => read('gateway', config)).toThrow('Say --api: e2e.')
	expect(read('generate', config).target).toBeUndefined()
	expect(
		read('env --app store --platform ios --environment stg', config).target
			?.environment,
	).toBe('stg')
	expect(() =>
		read('env --app store --platform ios --environment prd', config),
	).toThrow('--environment does not take "prd": use local or stg.')
})

it.each([
	[
		'',
		'Say the command: generate or check',
	],
	[
		'deploy',
		'the command does not take "deploy"',
	],
	[
		'generate check',
		'One command at a time.',
	],
	[
		'build --app customer --platform ios',
		'Say --environment: local or prd.',
	],
	[
		'run --app nobody --platform ios',
		'--app does not take "nobody": use customer or store.',
	],
	[
		'run --app store --platform ios --environment prd',
		'run is always local; for prd, use build.',
	],
	[
		'build --app store --platform ios --environment prd --api development',
		'--api is for local',
	],
	[
		'test --app store --platform ios',
		"Say --device: the simulator's id",
	],
	[
		'generate --build-number 0',
		'--build-number is a whole number, from 1 on.',
	],
])('refuses "%s" and says what to do', (line, message) => {
	expect(() => read(line)).toThrow(message)
})
