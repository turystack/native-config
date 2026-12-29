import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { parseEnv } from 'node:util'

import {
	appOf,
	identifierOf,
	identifierSuffix,
	LOCAL,
	type NativeConfig,
	type Settings,
	type Target,
	type VariableDeclaration,
	type Variables,
} from './config.js'
import { isThisMachine } from './local-address.js'
import { Problem } from './problem.js'

/** The variables a build takes: every app's, then the app's own, for its platform. */
export function variablesOf(
	config: NativeConfig,
	{ app, platform }: Target,
): VariableDeclaration[] {
	return [
		...(config.variables ?? []),
		...(appOf(config, app).variables ?? []),
	].filter((variable) => (variable.platform ?? platform) === platform)
}

/** The root's `.env`, with what the shell defines on top. */
export function readVariables(root: string, shell: Variables): Variables {
	const file = join(root, '.env')
	const written = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {}

	return {
		...written,
		...shell,
	}
}

export type EnvironmentRequest = {
	buildNumber: number
	/** Where a device reaches this machine. Only `local` uses it. */
	gateway?: string
	target: Target
	variables: Variables
}

/** This machine's address as the gateway's, the path kept; one from outside stays. */
function reachableAddress(value: string, gateway: string | undefined): string {
	return gateway !== undefined && isThisMachine(value)
		? `${gateway}${new URL(value).pathname.replace(/\/$/u, '')}`
		: value
}

/** What the build writes into the app. What is missing goes empty, and the command warns. */
export function settingsOf(
	config: NativeConfig,
	{ buildNumber, gateway, target, variables }: EnvironmentRequest,
): Settings {
	const { settingsPrefix: prefix } = config
	const settings: Settings = {
		[`${prefix}_BUILD_NUMBER`]: String(buildNumber),
		[`${prefix}_BUNDLE_SUFFIX`]: identifierSuffix(target.environment),
		[`${prefix}_ENVIRONMENT`]: target.environment,
	}

	for (const { address, name, setting } of variablesOf(config, target)) {
		const value = variables[name]?.trim() ?? ''

		settings[setting] = address ? reachableAddress(value, gateway) : value
	}

	return {
		...settings,
		...config.settings?.({
			...target,
			settings: {
				...settings,
			},
		}),
	}
}

const HEADER = 'Written by native-config. Never commit it.'

/** In an xcconfig `//` opens a comment: the empty `$()` between them keeps an address whole. */
export function xcconfigOf(settings: Settings, isDebug: boolean): string {
	return `${[
		`// ${HEADER}`,
		...Object.entries(settings).map(
			([name, value]) => `${name} = ${value.replaceAll('//', '/$()/')}`,
		),
		// With no DEBUG in the code, not even a debug copy of a store build holds its test options.
		...(isDebug
			? []
			: [
					'SWIFT_ACTIVE_COMPILATION_CONDITIONS =',
				]),
	].join('\n')}\n`
}

export function propertiesOf(settings: Settings): string {
	return `${[
		`# ${HEADER}`,
		...Object.entries(settings).map(([name, value]) => `${name}=${value}`),
	].join('\n')}\n`
}

type GoogleServices = {
	client?: {
		client_info?: {
			android_client_info?: {
				package_name?: string
			}
		}
	}[]
}

function googleServicesPath({ app, environment }: Target): string {
	return `apps/${app}/android/environments/${environment}/google-services.json`
}

/** What the app opens without, each with what it turns off. A warning: the build goes on. */
export function missingParts(
	config: NativeConfig,
	root: string,
	target: Target,
	variables: Variables,
): string[] {
	const missing = variablesOf(config, target)
		.filter(({ name }) => !variables[name]?.trim())
		.map(({ name, purpose }) => `${name}: ${purpose}`)
	const services = googleServicesPath(target)

	return target.platform === 'android' && !existsSync(join(root, services))
		? [
				...missing,
				`${services}: the app's Firebase, for its notifications`,
			]
		: missing
}

function googleServicesOf(
	config: NativeConfig,
	root: string,
	target: Target,
): string | undefined {
	const path = googleServicesPath(target)
	const file = join(root, path)

	if (!existsSync(file)) {
		return undefined
	}

	const identifier = identifierOf(config, target)
	const { client = [] } = JSON.parse(
		readFileSync(file, 'utf8'),
	) as GoogleServices
	const isRegistered = client.some(
		(registered) =>
			registered.client_info?.android_client_info?.package_name === identifier,
	)

	if (!isRegistered) {
		throw new Problem(
			`${path} does not have the app ${identifier}: register it in Firebase and download the file again.`,
		)
	}

	return file
}

/** The files a build reads its environment from; they stay out of git. */
export function environmentFiles(
	config: NativeConfig,
	{ app, platform }: Target,
): string[] {
	return platform === 'ios'
		? [
				`apps/${app}/ios/Environment.xcconfig`,
			]
		: [
				join(config.android.folder, 'environment.properties'),
				`apps/${app}/android/google-services.json`,
			]
}

export function writeEnvironment(
	config: NativeConfig,
	root: string,
	target: Target,
	settings: Settings,
): void {
	const [file = '', services] = environmentFiles(config, target).map((path) =>
		join(root, path),
	)
	// Before writing: a build refused leaves no half environment behind.
	const source = services && googleServicesOf(config, root, target)

	mkdirSync(dirname(file), {
		recursive: true,
	})
	writeFileSync(
		file,
		target.platform === 'ios'
			? xcconfigOf(settings, target.environment === LOCAL)
			: propertiesOf(settings),
		{
			mode: 0o600,
		},
	)

	if (services === undefined) {
		return
	}

	// With none for this environment, a copy left there would be another environment's.
	if (source) {
		copyFileSync(source, services)
	} else {
		rmSync(services, {
			force: true,
		})
	}
}

export function removeEnvironment(
	config: NativeConfig,
	root: string,
	target: Target,
): void {
	for (const path of environmentFiles(config, target)) {
		rmSync(join(root, path), {
			force: true,
		})
	}
}
