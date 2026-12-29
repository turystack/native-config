import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { onTestFinished } from 'vitest'

import type { NativeConfig, Target } from '../config.js'

export const MARK =
	'<svg viewBox="0 0 64 64"><rect fill="#0E0E10"/><g transform="scale(2)" fill="none"><circle cx="32" cy="32" r="12" fill="#2f6bff"/><path d="M20 20h24" stroke="#FFFFFF"/></g></svg>'

export const CONFIG: NativeConfig = {
	android: {
		folder: 'packages/mobile-ui/android',
	},
	apps: {
		customer: {
			android: {
				activity: 'com.acme.customer.CustomerActivity',
			},
			displayName: 'Acme',
			icon: {
				background: '#101114',
				colors: {
					'#2F6BFF': '#3B85FF',
				},
				source: 'packages/brand/mark.svg',
			},
			identifier: 'com.acme.customer',
			ios: {
				name: 'CustomerApp',
				packages: {
					'packages/mobile-ui/ios/MobileUI': [
						'CustomerApi',
						'MobileUI',
					],
				},
			},
			variables: [
				{
					name: 'GOOGLE_CUSTOMER_IOS_CLIENT_ID',
					platform: 'ios',
					purpose: 'the Google sign-in on the iPhone',
					setting: 'GOOGLE_CLIENT_ID',
				},
			],
		},
		store: {
			android: {
				activity: 'com.acme.store.StoreActivity',
			},
			displayName: 'Acme "Store"',
			identifier: 'com.acme.store',
			ios: {
				name: 'StoreApp',
			},
		},
	},
	ios: {
		packages: {
			'node_modules/@turystack/native-ui/ios': [
				'NativeUI',
			],
			'packages/mobile-ui/ios/MobileUI': [
				'MobileUI',
			],
		},
		team: 'ABCDE12345',
	},
	languages: [
		'en',
		'pt-BR',
	],
	settings: ({ settings }) => ({
		ACME_API_HOST: URL.parse(settings.ACME_API_URL ?? '')?.hostname ?? '',
	}),
	settingsPrefix: 'ACME',
	variables: [
		{
			address: true,
			name: 'API_URL',
			purpose: 'the address of the API',
			setting: 'ACME_API_URL',
		},
	],
	version: '1.2.0',
}

export function target(
	platform: Target['platform'],
	environment = 'local',
	app = 'customer',
): Target {
	return {
		app,
		environment,
		platform,
	}
}

export function write(root: string, path: string, content: string): void {
	const file = join(root, path)

	mkdirSync(dirname(file), {
		recursive: true,
	})
	writeFileSync(file, content)
}

/** A project's folder of this test alone, removed when it ends. */
export function temporaryRoot(): string {
	const root = mkdtempSync(join(tmpdir(), 'native-config-'))

	onTestFinished(() =>
		rmSync(root, {
			force: true,
			recursive: true,
		}),
	)
	write(root, 'packages/brand/mark.svg', MARK)

	return root
}
