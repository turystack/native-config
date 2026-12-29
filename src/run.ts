import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, relative } from 'node:path'

import {
	type ApiConfig,
	apisOf,
	type Target,
	type Variables,
} from './config.js'
import {
	missingParts,
	readVariables,
	removeEnvironment,
	settingsOf,
	writeEnvironment,
} from './environment.js'
import { destinationsOf, openGateway } from './gateway.js'
import { generate, staleGenerated } from './generate.js'
import { loadConfig } from './load-config.js'
import { ADDRESS_VARIABLE, machineAddress } from './local-address.js'
import { type Options, readCommandLine, readOptions } from './options.js'
import { Problem } from './problem.js'
import {
	buildResult,
	buildSteps,
	exportOptions,
	exportOptionsFile,
	isRelease,
	type Project,
	reviewSteps,
	runSteps,
	type Step,
	testSteps,
} from './steps.js'

/** What the command reaches outside itself; a test hands its own. */
export type Machine = {
	log: (line: string) => void
	runStep: (step: Step) => Promise<void>
	shell: Variables
	warn: (line: string) => void
	workingDirectory: string
}

const SHOWN = 20

/** Runs a step without stopping this process: the gateway answers the apps meanwhile. */
export async function runStep({
	argumentList,
	environment,
	folder,
	program,
}: Step): Promise<void> {
	const child = spawn(program, argumentList, {
		cwd: folder,
		env: {
			...process.env,
			...environment,
		},
		stdio: 'inherit',
	})
	const [status] = await once(child, 'exit').catch((error: Error) => {
		throw new Problem(`${program} did not open: ${error.message}.`)
	})

	if (status !== 0) {
		throw new Problem(`Stopped at ${program} ${argumentList[0]}.`)
	}
}

/** One run of the command, on one project. */
class Run {
	private readonly api: ApiConfig
	private readonly machine: Machine
	private readonly options: Options
	private readonly project: Project

	constructor(project: Project, options: Options, machine: Machine) {
		this.api = apisOf(project.config)[options.api] ?? {
			port: 0,
		}
		this.machine = machine
		this.options = options
		this.project = project
	}

	private variables(isLocal: boolean): Variables {
		return {
			...readVariables(this.project.root, this.machine.shell),
			...(isLocal ? this.api.variables : {}),
		}
	}

	private async gateway(variables: Variables): Promise<string> {
		return `http://${await machineAddress(variables[ADDRESS_VARIABLE])}:${this.api.port}`
	}

	private async steps(steps: Step[]): Promise<void> {
		for (const step of steps) {
			await this.machine.runStep(step)
		}
	}

	async generate(): Promise<void> {
		const { clientFiles, written } = await generate(this.project)

		for (const path of written) {
			this.machine.log(`wrote ${path}`)
		}

		this.machine.log(
			`✓ projects, texts and icons up to date, ${clientFiles} files of the API's clients written`,
		)
	}

	async check(): Promise<void> {
		const stale = await staleGenerated(this.project)

		if (stale.length > 0) {
			throw new Problem(
				[
					`${stale.length} generated file(s) out of date; run native-config generate:`,
					...stale.slice(0, SHOWN).map((path) => `  ${path}`),
				].join('\n'),
			)
		}

		this.machine.log('✓ every generated file is up to date')
	}

	async environment(target: Target): Promise<void> {
		const { config, root } = this.project
		const isLocal = !isRelease(target)
		const variables = this.variables(isLocal)
		const gateway = isLocal ? await this.gateway(variables) : undefined

		writeEnvironment(
			config,
			root,
			target,
			settingsOf(config, {
				buildNumber: this.options.buildNumber,
				gateway,
				target,
				variables,
			}),
		)

		if (gateway) {
			this.machine.log(
				`The app talks to ${gateway}: outside native-config run, keep native-config gateway open.`,
			)
		}

		const missing = missingParts(config, root, target, variables)

		if (missing.length > 0) {
			this.machine.warn(
				[
					'The app goes without these, missing in the .env or in Firebase:',
					...missing.map((part) => `  ${part}`),
				].join('\n'),
			)
		}
	}

	/** Stays open until Ctrl+C, so the app is still answered after the other steps. */
	async serve(): Promise<void> {
		const variables = this.variables(true)
		const gateway = await this.gateway(variables)
		const isOpened = await openGateway(gateway, destinationsOf(variables))

		await this.api.open?.({
			root: this.project.root,
			variables,
		})
		this.machine.log(
			isOpened
				? `Apps answered at ${gateway}. Ctrl+C closes it.`
				: `${gateway} is already open in another command: the apps use that one.`,
		)
	}

	async build(target: Target): Promise<void> {
		const { root } = this.project
		const { format } = this.options

		try {
			await this.environment(target)

			if (target.platform === 'ios') {
				const plist = exportOptionsFile(root, target)

				mkdirSync(dirname(plist), {
					recursive: true,
				})
				writeFileSync(plist, exportOptions(this.project, target))
			}

			await this.steps(buildSteps(this.project, target, format))
		} finally {
			// Nobody who opens the project next builds a release without asking for it.
			if (isRelease(target)) {
				removeEnvironment(this.project.config, root, target)
			}
		}

		this.machine.log(
			`✓ ${relative(root, buildResult(this.project, target, format))}`,
		)
	}

	async start(): Promise<void> {
		const { command, device, target } = this.options

		if (command === 'generate' || command === 'check') {
			return this[command]()
		}

		if (target === undefined) {
			return this.serve()
		}

		if (command === 'build') {
			return this.build(target)
		}

		await this.environment(target)

		if (command === 'test') {
			await this.steps(testSteps(this.project, target, device))
		}

		if (command === 'run') {
			await this.serve()
			await this.steps([
				...runSteps(this.project, target, device),
				...reviewSteps(this.project.root),
			])
		}
	}
}

export async function run(
	argumentList: string[],
	machine: Machine,
): Promise<void> {
	const commandLine = readCommandLine(argumentList)
	const project = await loadConfig(machine.workingDirectory, commandLine.config)

	await new Run(
		project,
		readOptions(project.config, commandLine),
		machine,
	).start()
}
