import { expect, it } from 'vitest'

import { CONFIG } from './__fixtures__/project.js'
import { appOf } from './config.js'
import { xcodeFiles, xcodeProject, xcodeScheme } from './xcode-project.js'

const customer = appOf(CONFIG, 'customer')
const project = xcodeProject(CONFIG, customer)

it('takes the environment from the build’s file, never from the project', () => {
	expect(project).toContain('path = Environment.xcconfig')
	expect(project).toContain(
		'PRODUCT_BUNDLE_IDENTIFIER = "com.acme.customer$(ACME_BUNDLE_SUFFIX)"',
	)
	expect(project).toContain('CURRENT_PROJECT_VERSION = "$(ACME_BUILD_NUMBER)"')
	expect(project).toContain('MARKETING_VERSION = 1.2.0;')
	expect(project).not.toContain('ACME_API_URL')
})

it('links what every app links, then the app’s own, a product once', () => {
	expect(project).toContain(
		'relativePath = "../../../node_modules/@turystack/native-ui/ios"',
	)
	expect(project.match(/\/\* MobileUI in Frameworks \*\//gu)).toHaveLength(1)
	expect(project).toContain('CustomerApi in Frameworks')
	expect(xcodeProject(CONFIG, appOf(CONFIG, 'store'))).not.toContain(
		'CustomerApi',
	)
})

it('points every reference at something the file defines', () => {
	const defined = new Set(
		[
			...project.matchAll(/^\t\t([0-9A-F]{24}) .*=/gmu),
		].map((match) => match[1]),
	)
	const used = [
		...project.matchAll(/\b[0-9A-F]{24}\b/gu),
	].map((match) => match[0])

	expect(used.filter((id) => !defined.has(id))).toEqual([])
})

it('has the app’s target and its unit tests’, and archives the store’s build', () => {
	const targets = [
		...project.matchAll(/isa = PBXNativeTarget;[\s\S]*?\tname = (\w+);/gu),
	].map((match) => match[1])

	expect(targets).toEqual([
		'CustomerApp',
		'CustomerAppTests',
	])
	expect(xcodeScheme(customer)).toContain(
		'<ArchiveAction buildConfiguration="Release"',
	)
})

it('writes the languages, the system and a name with quotes as Xcode reads them', () => {
	expect(project).toContain('knownRegions = (en, "pt-BR", Base, );')
	expect(project).toContain('IPHONEOS_DEPLOYMENT_TARGET = 18.0;')
	expect(
		xcodeProject(
			{
				...CONFIG,
				ios: {
					...CONFIG.ios,
					deploymentTarget: '19.0',
				},
				languages: [
					'pt-BR',
				],
			},
			appOf(CONFIG, 'store'),
		),
	).toMatch(/19\.0;[\s\S]*Acme \\"Store\\"[\s\S]*/u)
})

it('gives each app its project and its scheme', () => {
	expect(Object.keys(xcodeFiles(CONFIG))).toEqual([
		'apps/customer/ios/CustomerApp.xcodeproj/project.pbxproj',
		'apps/customer/ios/CustomerApp.xcodeproj/xcshareddata/xcschemes/CustomerApp.xcscheme',
		'apps/store/ios/StoreApp.xcodeproj/project.pbxproj',
		'apps/store/ios/StoreApp.xcodeproj/xcshareddata/xcschemes/StoreApp.xcscheme',
	])
})
