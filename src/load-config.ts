import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import type { NativeConfig } from './config.js'
import { Problem } from './problem.js'

export const CONFIG_FILE = 'native.config.ts'

type Check = [
	isRight: (config: NativeConfig) => boolean,
	message: string,
]

const VERSION = /^\d+\.\d+\.\d+$/u
const IDENTIFIER = /^[A-Za-z][\w-]*(?:\.[A-Za-z][\w-]*)+$/u
const NAME = /^[A-Za-z]\w*$/u
const FOLDER = /^[a-z][a-z0-9-]*$/u

/** What Xcode and Gradle take literally, and would otherwise refuse far from here. */
const CHECKS: Check[] = [
	[
		(config) => Object.keys(config.apps ?? {}).length > 0,
		'apps lists no app',
	],
	[
		(config) => Object.keys(config.apps).every((name) => FOLDER.test(name)),
		"an app's name is its folder in apps/: lower case, digits and hyphens",
	],
	[
		(config) =>
			Object.values(config.apps).every(({ identifier }) =>
				IDENTIFIER.test(identifier),
			),
		"an app's identifier is reverse DNS: com.acme.customer",
	],
	[
		(config) =>
			Object.values(config.apps).every(({ ios }) => NAME.test(ios?.name)),
		"an app's ios.name is a Swift name: CustomerApp",
	],
	[
		(config) => Boolean(config.ios?.team && config.ios.packages),
		'ios needs its team and its packages',
	],
	[
		(config) => Boolean(config.android?.folder),
		'android needs the folder of its Gradle build',
	],
	[
		(config) => (config.languages ?? []).length > 0,
		'languages lists no language',
	],
	[
		(config) => VERSION.test(config.version),
		'version is <major>.<minor>.<patch>, the one both stores show',
	],
	[
		(config) => NAME.test(config.settingsPrefix),
		'settingsPrefix is a word: ACME gives ACME_ENVIRONMENT',
	],
]

export function validateConfig(value: unknown, file: string): NativeConfig {
	if (typeof value !== 'object' || value === null) {
		throw new Problem(`${file} must export default defineNativeConfig({ … }).`)
	}

	const config = value as NativeConfig

	for (const [isRight, message] of CHECKS) {
		if (!isRight(config)) {
			throw new Problem(`${file}: ${message}.`)
		}
	}

	return config
}

/** Loads the config; its folder is the project's root, which every path starts from. */
export async function loadConfig(
	workingDirectory: string,
	file = CONFIG_FILE,
): Promise<{
	config: NativeConfig
	root: string
}> {
	const path = resolve(workingDirectory, file)

	if (!existsSync(path)) {
		throw new Problem(`There is no ${path}: create it, or pass --config.`)
	}

	const loaded = (await import(pathToFileURL(path).href)) as {
		default?: unknown
	}

	return {
		config: validateConfig(loaded.default, path),
		root: dirname(path),
	}
}
