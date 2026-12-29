import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { CONFIG, target, temporaryRoot, write } from './__fixtures__/project.js'
import type { Target, Variables } from './config.js'
import {
	missingParts,
	propertiesOf,
	readVariables,
	removeEnvironment,
	settingsOf,
	writeEnvironment,
	xcconfigOf,
} from './environment.js'

const LOCAL: Variables = {
	API_URL: 'http://localhost:3000/v1/',
	GOOGLE_CUSTOMER_IOS_CLIENT_ID: ' 1-customer ',
}

const settings = (to: Target, variables = LOCAL, gateway?: string) =>
	settingsOf(CONFIG, {
		buildNumber: 7,
		gateway,
		target: to,
		variables,
	})

describe('the settings of a build', () => {
	it('are the same names in every environment, only the store’s has no suffix', () => {
		expect(settings(target('ios'))).toEqual({
			ACME_API_HOST: 'localhost',
			ACME_API_URL: 'http://localhost:3000/v1/',
			ACME_BUILD_NUMBER: '7',
			ACME_BUNDLE_SUFFIX: '.local',
			ACME_ENVIRONMENT: 'local',
			GOOGLE_CLIENT_ID: '1-customer',
		})
		expect(settings(target('ios', 'stg')).ACME_BUNDLE_SUFFIX).toBe('.stg')
		expect(settings(target('ios', 'prd')).ACME_BUNDLE_SUFFIX).toBe('')
	})

	it('go only to the platform and the app that read them', () => {
		expect(settings(target('android'))).not.toHaveProperty('GOOGLE_CLIENT_ID')
		expect(settings(target('ios', 'local', 'store'))).not.toHaveProperty(
			'GOOGLE_CLIENT_ID',
		)
	})

	it('reach this machine through the gateway, and leave an outside address alone', () => {
		const gateway = 'http://192.168.0.10:38930'

		expect(settings(target('ios'), LOCAL, gateway).ACME_API_URL).toBe(
			`${gateway}/v1`,
		)
		expect(
			settings(
				target('ios'),
				{
					API_URL: 'https://api.example.com',
				},
				gateway,
			).ACME_API_URL,
		).toBe('https://api.example.com')
	})

	it('go empty when they are missing, and the command says what each one turns off', () => {
		const root = temporaryRoot()

		expect(settings(target('android'), {}).ACME_API_URL).toBe('')
		expect(missingParts(CONFIG, root, target('android'), {})).toEqual([
			'API_URL: the address of the API',
			"apps/customer/android/environments/local/google-services.json: the app's Firebase, for its notifications",
		])
		expect(missingParts(CONFIG, root, target('ios'), LOCAL)).toEqual([])
	})
})

it('reads the .env, and the shell on top of it', () => {
	const root = temporaryRoot()

	expect(readVariables(root, {})).toEqual({})
	write(root, '.env', 'API_URL=http://localhost:3000\nOTHER="b"\n')
	expect(
		readVariables(root, {
			API_URL: 'http://localhost:4010',
		}),
	).toEqual({
		API_URL: 'http://localhost:4010',
		OTHER: 'b',
	})
})

it('writes an address no xcconfig cuts, and takes debug code out of a release', () => {
	const local = xcconfigOf(settings(target('ios')), true)

	expect(local).toContain('ACME_API_URL = http:/$()/localhost:3000/v1/')
	expect(local).not.toContain('SWIFT_ACTIVE_COMPILATION_CONDITIONS')
	expect(xcconfigOf({}, false)).toContain(
		'SWIFT_ACTIVE_COMPILATION_CONDITIONS =\n',
	)
	expect(propertiesOf(settings(target('android')))).toContain(
		'\nACME_API_URL=http://localhost:3000/v1/\n',
	)
})

describe('the files of an environment', () => {
	const services = (identifier: string) =>
		JSON.stringify({
			client: [
				{
					client_info: {
						android_client_info: {
							package_name: identifier,
						},
					},
				},
			],
		})
	const COPY = 'apps/customer/android/google-services.json'
	const SOURCE = 'apps/customer/android/environments/local/google-services.json'
	const PROPERTIES = 'packages/mobile-ui/android/environment.properties'

	it('are only the owner’s to read, and leave with the environment', () => {
		const root = temporaryRoot()
		const file = join(root, 'apps/customer/ios/Environment.xcconfig')

		writeEnvironment(CONFIG, root, target('ios'), settings(target('ios')))
		expect(statSync(file).mode & 0o777).toBe(0o600)
		removeEnvironment(CONFIG, root, target('ios'))
		expect(existsSync(file)).toBe(false)
	})

	it('carry this environment’s Firebase, never what another one left', () => {
		const root = temporaryRoot()
		const to = target('android')

		write(root, COPY, 'of prd')
		writeEnvironment(CONFIG, root, to, settings(to))
		expect(existsSync(join(root, COPY))).toBe(false)

		write(root, SOURCE, services('com.acme.customer.local'))
		writeEnvironment(CONFIG, root, to, settings(to))
		expect(readFileSync(join(root, COPY), 'utf8')).toContain('customer.local')
		expect(readFileSync(join(root, PROPERTIES), 'utf8')).toContain(
			'ACME_ENVIRONMENT=local',
		)
	})

	it.each([
		services('com.acme.customer'),
		'{}',
	])('are not written half when Firebase has another app', (content) => {
		const root = temporaryRoot()
		const to = target('android')

		write(root, SOURCE, content)
		expect(() => writeEnvironment(CONFIG, root, to, settings(to))).toThrow(
			/does not have the app com\.acme\.customer\.local/u,
		)
		expect(existsSync(join(root, PROPERTIES))).toBe(false)
	})
})
