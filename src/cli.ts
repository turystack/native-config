#!/usr/bin/env node
import { USAGE } from './options.js'
import { Problem } from './problem.js'
import { run, runStep } from './run.js'

const argumentList = process.argv.slice(2)

try {
	if (argumentList.includes('--help') || argumentList.includes('-h')) {
		console.log(USAGE)
	} else {
		await run(argumentList, {
			log: console.log,
			runStep,
			shell: process.env,
			warn: console.warn,
			workingDirectory: process.cwd(),
		})
	}
} catch (error) {
	const isUnknownOption =
		error instanceof TypeError &&
		'code' in error &&
		String(error.code).startsWith('ERR_PARSE_ARGS')

	if (error instanceof Problem) {
		console.error(`✗ ${error.message}`)
	} else if (isUnknownOption) {
		console.error(`✗ ${error.message}\n\n${USAGE}`)
	} else {
		console.error(error)
	}

	// Without waiting for the gateway, which would stay open.
	process.exit(1)
}
