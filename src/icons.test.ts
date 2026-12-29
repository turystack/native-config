import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { CONFIG, MARK, temporaryRoot } from './__fixtures__/project.js'
import { appOf, type IconConfig, type NativeConfig } from './config.js'
import {
	drawingOf,
	iconFiles,
	iconSvg,
	launchSvg,
	staleIcons,
	writeIcons,
} from './icons.js'

const ICON = appOf(CONFIG, 'customer').icon as IconConfig

function withIcon(icon: Partial<IconConfig>): NativeConfig {
	return {
		...CONFIG,
		apps: {
			customer: {
				...appOf(CONFIG, 'customer'),
				icon: {
					...ICON,
					...icon,
				},
			},
		},
	}
}

describe('the drawing', () => {
	it('leaves the web’s frame behind and takes the app’s colours', () => {
		const { content, side } = drawingOf(MARK, ICON)

		expect(side).toBe(64)
		expect(content).not.toContain('#0E0E10')
		expect(content).toContain('fill="#3B85FF"')
		expect(content).toContain('stroke="#FFFFFF"')
	})

	it('is refused without its group, or in a frame that is not square', () => {
		expect(() => drawingOf('<svg viewBox="0 0 64 64"/>', ICON)).toThrow(
			'has no <g>',
		)
		for (const frame of [
			'viewBox="0 0 64 32"',
			'width="64"',
		]) {
			expect(() => drawingOf(`<svg ${frame}><g></g></svg>`, ICON)).toThrow(
				'needs a square viewBox',
			)
		}
	})

	it('rises on the launch screen as much as on the icon', () => {
		const drawing = {
			content: '',
			side: 64,
		}
		const raised = {
			...ICON,
			offset: -3.1,
		}

		expect(iconSvg(drawing, raised).toString()).toContain(
			'translate(32 28.9) scale(0.62)',
		)
		expect(launchSvg(drawing, raised).toString()).toContain(
			'translate(0 -5.000)',
		)
		expect(launchSvg(drawing, ICON).toString()).toContain('translate(0 0.000)')
	})
})

describe('the images', () => {
	it('come in each system’s size, the icons with no transparency for the store', async () => {
		const files = await iconFiles(
			withIcon({
				copies: {
					imageSets: [
						'packages/mobile-ui/Mark.imageset',
					],
					images: [
						'packages/mobile-ui/mark.png',
					],
				},
			}),
			temporaryRoot(),
		)
		const sizes = await Promise.all(
			Object.entries(files).map(async ([path, content]) => {
				const { hasAlpha, width } = await sharp(content).metadata()

				return `${path.split('/').slice(-2).join('/')} ${width} ${hasAlpha}`
			}),
		)

		expect(sizes.sort()).toEqual([
			'AppIcon.appiconset/AppIcon.png 1024 false',
			'LaunchLogo.imageset/LaunchLogo@2x.png 192 true',
			'LaunchLogo.imageset/LaunchLogo@3x.png 288 true',
			'Mark.imageset/LaunchLogo@2x.png 192 true',
			'Mark.imageset/LaunchLogo@3x.png 288 true',
			'drawable-nodpi/app_icon.png 432 false',
			'mobile-ui/mark.png 288 true',
		])
	})

	it('are named when they are missing or changed, not when only compressed otherwise', async () => {
		const root = temporaryRoot()
		const files = await iconFiles(CONFIG, root)
		const [first = ''] = Object.keys(files)

		expect(await writeIcons(root, files)).toHaveLength(4)
		expect(await writeIcons(root, files)).toEqual([])

		const file = join(root, first)

		writeFileSync(
			file,
			await sharp(files[first])
				.png({
					compressionLevel: 0,
				})
				.toBuffer(),
		)
		expect(await staleIcons(root, files)).toEqual([])

		writeFileSync(file, await sharp(files[first]).negate().png().toBuffer())
		expect(await staleIcons(root, files)).toEqual([
			first,
		])
	})

	it('are refused when the drawing is not there', async () => {
		await expect(
			iconFiles(
				withIcon({
					source: 'none.svg',
				}),
				temporaryRoot(),
			),
		).rejects.toThrow('There is no none.svg, the icon of customer.')
	})
})
