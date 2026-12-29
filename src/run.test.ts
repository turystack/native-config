import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { CONFIG, temporaryRoot, write } from './__fixtures__/project.js'
import type { Variables } from './config.js'
import { run, runStep } from './run.js'
import type { Step } from './steps.js'

const OPENAPI = {
	info: {
		title: 'Customer',
		version: '1.0.0',
	},
	openapi: '3.1.0',
	paths: {},
}

async function freePort(): Promise<number> {
	const server = createServer()

	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))

	const { port } = server.address() as {
		port: number
	}

	await new Promise((resolve) => server.close(resolve))

	return port
}

/** A project on disk, its config loaded as the command loads it. */
async function project(more = '') {
	const root = temporaryRoot()
	const port = await freePort()

	write(root, 'openapi/customer.json', JSON.stringify(OPENAPI))
	write(root, 'texts/customer.txt', 'order.title|Order|Pedido\n')
	write(root, 'package.json', '{"type":"module"}')
	write(
		root,
		'native.config.ts',
		`import { appendFileSync } from 'node:fs'

const config = ${JSON.stringify(CONFIG)}

export default {
  ...config,
  apis: {
    development: { port: ${port} },
    e2e: {
      port: ${port},
      variables: { API_URL: 'http://localhost:4010' },
      open: async ({ root }: { root: string }) => appendFileSync(root + '/opened', 'yes'),
    },
  },
  clients: [{
    input: { path: 'openapi/customer.json' },
    output: { path: 'clients/customer' },
    plugins: [{ name: 'title', generate: () => [{ path: 'Title.swift', content: 'title' }] }],
  }],
  files: () => ({ 'routes.ts': 'export type Route = never\\n' }),
  texts: { tables: [{ source: 'texts/customer.txt', ios: 'texts/Localizable.xcstrings' }] },
  ${more}
}
`,
	)

	const lines: string[] = []
	const steps: Step[] = []

	return {
		lines,
		native: (command: string, shell: Variables = {}, fails = false) =>
			run(command.split(' '), {
				log: (line) => lines.push(line),
				runStep: async (step) => {
					steps.push(step)

					if (fails) {
						throw new Error('the build failed')
					}
				},
				shell: {
					MOBILE_HOST_ADDRESS: '127.0.0.1',
					...shell,
				},
				warn: (line) => lines.push(line),
				workingDirectory: root,
			}),
		port,
		read: (path: string) => readFileSync(join(root, path), 'utf8'),
		root,
		steps,
	}
}

describe('generate and check', () => {
	it('write every generated file once, and the check names what changed since', async () => {
		const { lines, native, read, root } = await project()

		await expect(native('check')).rejects.toThrow(
			/^\d+ generated file\(s\) out of date; run native-config generate:/u,
		)
		await native('generate')

		for (const path of [
			'apps/customer/ios/CustomerApp.xcodeproj/project.pbxproj',
			'apps/customer/android/src/main/res/drawable-nodpi/app_icon.png',
			'clients/customer/Title.swift',
			'routes.ts',
			'texts/Localizable.xcstrings',
		]) {
			expect(existsSync(join(root, path)), path).toBe(true)
		}

		expect(lines).toContain('wrote routes.ts')
		expect(read('texts/Localizable.xcstrings')).toContain('Pedido')
		await native('check')
		expect(lines.at(-1)).toBe('✓ every generated file is up to date')

		lines.length = 0
		write(root, 'routes.ts', 'by hand')
		await native('generate')
		expect(lines.filter((line) => line.startsWith('wrote'))).toEqual([
			'wrote routes.ts',
		])

		write(root, 'clients/customer/Title.swift', 'by hand')
		await expect(native('check')).rejects.toThrow(
			'clients/customer/Title.swift',
		)
	})

	it('need neither clients, nor texts, nor files', async () => {
		const { lines, native } = await project(
			'clients: undefined, files: undefined, texts: undefined,',
		)

		await native('generate')
		await native('check')
		expect(lines.at(-1)).toBe('✓ every generated file is up to date')
	})

	it('tell a wrong text or contract without a stack', async () => {
		const { native, root } = await project()

		write(root, 'texts/customer.txt', 'order.title|Order\n')
		await expect(native('generate')).rejects.toMatchObject({
			message: expect.stringContaining('texts/customer.txt'),
			name: 'Problem',
		})
	})
})

describe('an environment', () => {
	it('of this machine goes through the gateway, and says what is missing', async () => {
		const { lines, native, port, read } = await project()

		await native(
			'env --app customer --platform android --environment local --api e2e',
		)
		expect(read('packages/mobile-ui/android/environment.properties')).toContain(
			`ACME_API_URL=http://127.0.0.1:${port}\n`,
		)
		expect(lines.join('\n')).toContain('keep native-config gateway open')
		expect(lines.join('\n')).toContain('google-services.json')
	})
})

describe('a build', () => {
	const COMMAND = 'build --app customer --platform ios --environment'

	it('leaves no release environment behind, even when it fails', async () => {
		const { lines, native, root, steps } = await project()
		const file = join(root, 'apps/customer/ios/Environment.xcconfig')
		const shell = {
			API_URL: 'https://api.example.com',
		}

		await native(`${COMMAND} prd --build-number 9`, shell)
		expect(steps).toHaveLength(2)
		expect(lines.at(-1)).toBe('✓ apps/customer/build/ios/prd/CustomerApp.ipa')
		expect(
			existsSync(
				join(root, 'apps/customer/build/ios/prd/export-options.plist'),
			),
		).toBe(true)
		expect(existsSync(file)).toBe(false)

		await expect(native(`${COMMAND} prd`, shell, true)).rejects.toThrow(
			'the build failed',
		)
		expect(existsSync(file)).toBe(false)

		await native(`${COMMAND} local`, shell)
		expect(existsSync(file)).toBe(true)
	})
})

describe('the local app', () => {
	it('runs with the gateway open and what its API needs, then a second command shares it', async () => {
		const { lines, native, port, read, steps } = await project()

		await native('run --app customer --platform android --api e2e')
		expect(read('opened')).toBe('yes')
		expect(steps.map(({ argumentList }) => argumentList.at(-1))).toEqual([
			':customer:installDebug',
			'com.acme.customer.local/com.acme.customer.CustomerActivity',
		])
		expect(lines).toContain(
			`Apps answered at http://127.0.0.1:${port}. Ctrl+C closes it.`,
		)

		await native('gateway --api e2e')
		expect(lines.at(-1)).toContain('is already open in another command')
	})

	it('is tested without the gateway', async () => {
		const { native, steps } = await project()

		await native('test --app store --platform android')
		expect(steps).toHaveLength(1)
		expect(steps[0]?.argumentList).toContain(':store:testDebugUnitTest')
	})
})

describe('a step', () => {
	const step = (code: string, program = process.execPath): Step => ({
		argumentList: [
			'-e',
			code,
		],
		environment: {
			STEP: '3',
		},
		folder: process.cwd(),
		program,
	})

	it('gets its own environment, and stops the command when it fails', async () => {
		await runStep(step('process.exit(process.env.STEP === "3" ? 0 : 1)'))
		await expect(runStep(step('process.exit(2)'))).rejects.toThrow(
			/^Stopped at .* -e\.$/u,
		)
		await expect(runStep(step('', 'no-such-program'))).rejects.toThrow(
			'no-such-program did not open',
		)
	})
})
