import { parseArgs } from 'node:util'

import {
	apisOf,
	DEFAULT_API,
	environmentsOf,
	LOCAL,
	type NativeConfig,
	PLATFORMS,
	type Target,
} from './config.js'
import { Problem } from './problem.js'
import { PACKAGE_FORMATS, type PackageFormat } from './steps.js'

export const COMMANDS = [
	'generate',
	'check',
	'env',
	'build',
	'run',
	'test',
	'gateway',
] as const

export type Command = (typeof COMMANDS)[number]

export type Options = {
	api: string
	buildNumber: number
	command: Command
	device?: string
	format: PackageFormat
	target?: Target
}

export const USAGE = `Usage: native-config <command> [--config <file>]

  generate   writes the Xcode projects, the icons, the clients of the API and the texts
  check      writes nothing: exits 1 when a generated file is out of date, naming it
  env        --app <app> --platform <ios|android> --environment <name> [--api <name>]
             leaves the environment ready to open the app in Xcode or Android Studio
  build      --app <app> --platform <ios|android> --environment <name>
             [--format aab|apk] [--build-number <number>]
  run        --app <app> --platform <ios|android> [--api <name>] [--device <id>]
  test       --app <app> --platform <ios|android> [--device <simulator's id, on ios>]
  gateway    [--api <name>]
             answers the local apps at this machine's address; run already opens it`

/** What the command line says, before the config is known. */
export type CommandLine = {
	command?: string
	config?: string
	values: Record<string, string | undefined>
}

const NAMES = [
	'api',
	'app',
	'build-number',
	'config',
	'device',
	'environment',
	'format',
	'platform',
]

export function readCommandLine(argumentList: string[]): CommandLine {
	const { positionals, values } = parseArgs({
		allowPositionals: true,
		args: argumentList,
		options: Object.fromEntries(
			NAMES.map((name) => [
				name,
				{
					type: 'string' as const,
				},
			]),
		),
	})

	if (positionals.length > 1) {
		throw new Problem(`One command at a time.\n\n${USAGE}`)
	}

	return {
		command: positionals[0],
		config: values.config,
		values,
	}
}

function chosen<Value extends string>(
	name: string,
	values: readonly Value[],
	value: string | undefined,
): Value {
	const found = values.find((candidate) => candidate === value)

	if (found !== undefined) {
		return found
	}

	const choices = values.join(' or ')

	throw new Problem(
		value === undefined
			? `Say ${name}: ${choices}.\n\n${USAGE}`
			: `${name} does not take "${value}": use ${choices}.`,
	)
}

function buildNumberOf(value = '1'): number {
	if (!/^[1-9]\d{0,8}$/u.test(value)) {
		throw new Problem('--build-number is a whole number, from 1 on.')
	}

	return Number(value)
}

export function readOptions(
	config: NativeConfig,
	{ command: name, values }: CommandLine,
): Options {
	const command = chosen('the command', COMMANDS, name)
	const needsTarget = [
		'build',
		'env',
		'run',
		'test',
	].includes(command)
	// These two run on this machine, so there is no environment to choose.
	const isLocal = command === 'run' || command === 'test'

	if (isLocal && (values.environment ?? LOCAL) !== LOCAL) {
		throw new Problem(
			`${command} is always ${LOCAL}; for ${values.environment}, use build.`,
		)
	}

	const target = needsTarget
		? {
				app: chosen('--app', Object.keys(config.apps), values.app),
				environment: isLocal
					? LOCAL
					: chosen('--environment', environmentsOf(config), values.environment),
				platform: chosen('--platform', PLATFORMS, values.platform),
			}
		: undefined
	const apis = Object.keys(apisOf(config))
	const needsApi = target ? target.environment === LOCAL : command === 'gateway'
	const fallback =
		apis.includes(DEFAULT_API) || !needsApi ? DEFAULT_API : undefined
	const api =
		values.api === undefined && fallback
			? fallback
			: chosen('--api', apis, values.api)

	if (values.api !== undefined && target && target.environment !== LOCAL) {
		throw new Problem(
			`--api is for ${LOCAL}: ${target.environment} reads its address from the variables.`,
		)
	}

	if (
		command === 'test' &&
		target?.platform === 'ios' &&
		values.device === undefined
	) {
		throw new Problem(
			"Say --device: the simulator's id (xcrun simctl list devices).",
		)
	}

	return {
		api,
		buildNumber: buildNumberOf(values['build-number']),
		command,
		device: values.device,
		format: chosen('--format', PACKAGE_FORMATS, values.format ?? 'aab'),
		target,
	}
}
