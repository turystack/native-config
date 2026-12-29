import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import sharp from 'sharp'

import type { IconConfig, NativeConfig } from './config.js'
import { writeFile } from './files.js'
import { Problem } from './problem.js'

type Drawing = {
	content: string
	/** The side of its square `viewBox`. */
	side: number
}

const DEFAULT_SCALE = 0.62
const CANVAS = 1024
const APP_ICON = 1024
/** Android masks the middle 72 of 108: the whole icon is drawn at 4x of it. */
const ANDROID_ICON = 432
const LAUNCH = 96
/** What another version of the converter changes on a stroke's edge, and nobody sees. */
const PIXEL_TOLERANCE = 8

/** The drawing of a mark — what is in its `<g>` —, with the colours the app gives it. */
export function drawingOf(
	svg: string,
	{ colors = {}, source }: Pick<IconConfig, 'colors' | 'source'>,
): Drawing {
	const [, content] = /<g\b[^>]*>([\s\S]*)<\/g>/u.exec(svg) ?? []
	const [, side, height] = /\bviewBox="0 0 ([\d.]+) ([\d.]+)"/u.exec(svg) ?? []

	if (content === undefined) {
		throw new Problem(`${source} has no <g> with the drawing.`)
	}

	if (side === undefined || side !== height) {
		throw new Problem(`${source} needs a square viewBox: "0 0 64 64".`)
	}

	const byColor = new Map(
		Object.entries(colors).map(([from, to]) => [
			from.toLowerCase(),
			to,
		]),
	)

	return {
		content: content.replaceAll(
			/#[0-9a-f]{6}\b/giu,
			(color) => byColor.get(color.toLowerCase()) ?? color,
		),
		side: Number(side),
	}
}

function framed(content: string, side: number): Buffer {
	return Buffer.from(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}" viewBox="0 0 ${side} ${side}">${content}</svg>`,
	)
}

export function iconSvg(
	{ content, side }: Drawing,
	{ background, offset = 0, scale = DEFAULT_SCALE }: IconConfig,
): Buffer {
	const middle = side / 2

	return framed(
		`<rect width="${side}" height="${side}" fill="${background}"/><g transform="translate(${middle} ${middle + offset}) scale(${scale}) translate(-${middle} -${middle})" fill="none">${content}</g>`,
		side,
	)
}

/** The drawing at full size with no background, at the height the icon shows it. */
export function launchSvg(
	{ content, side }: Drawing,
	{ offset = 0, scale = DEFAULT_SCALE }: IconConfig,
): Buffer {
	return framed(
		`<g transform="translate(0 ${(offset / scale).toFixed(3)})" fill="none">${content}</g>`,
		side,
	)
}

function image(svg: Buffer, size: number, isOpaque = false): Promise<Buffer> {
	const drawn = sharp(svg).resize(size)

	// The App Store refuses an icon with an alpha channel.
	return (isOpaque ? drawn.removeAlpha() : drawn).png().toBuffer()
}

/** The icons, the launch images and their copies, by their path from the root. */
export async function iconFiles(
	config: NativeConfig,
	root: string,
): Promise<Record<string, Buffer>> {
	const files: Record<string, Buffer> = {}

	for (const [app, { icon, ios }] of Object.entries(config.apps)) {
		if (icon === undefined) {
			continue
		}

		const source = join(root, icon.source)

		if (!existsSync(source)) {
			throw new Problem(`There is no ${icon.source}, the icon of ${app}.`)
		}

		const drawing = drawingOf(readFileSync(source, 'utf8'), icon)
		const full = iconSvg(drawing, icon)
		const launch = launchSvg(drawing, icon)
		const twice = await image(launch, LAUNCH * 2)
		const thrice = await image(launch, LAUNCH * 3)
		const assets = `apps/${app}/ios/${ios.name}/Assets.xcassets`

		files[`${assets}/AppIcon.appiconset/AppIcon.png`] = await image(
			full,
			APP_ICON,
			true,
		)
		files[`apps/${app}/android/src/main/res/drawable-nodpi/app_icon.png`] =
			await image(full, ANDROID_ICON, true)

		for (const folder of [
			`${assets}/LaunchLogo.imageset`,
			...(icon.copies?.imageSets ?? []),
		]) {
			files[`${folder}/LaunchLogo@2x.png`] = twice
			files[`${folder}/LaunchLogo@3x.png`] = thrice
		}

		for (const file of icon.copies?.images ?? []) {
			files[file] = thrice
		}
	}

	return files
}

async function pixelsOf(content: Buffer) {
	const { data, info } = await sharp(content).raw().toBuffer({
		resolveWithObject: true,
	})

	return {
		data,
		shape: `${info.width}x${info.height}x${info.channels}`,
	}
}

async function isSameImage(
	current: Buffer,
	expected: Buffer,
): Promise<boolean> {
	if (current.equals(expected)) {
		return true
	}

	const before = await pixelsOf(current)
	const after = await pixelsOf(expected)

	return (
		before.shape === after.shape &&
		before.data.every(
			(value, index) =>
				Math.abs(value - (after.data[index] ?? 0)) <= PIXEL_TOLERANCE,
		)
	)
}

/** Compares what is seen, not the bytes: one drawing compresses otherwise on another machine. */
export async function staleIcons(
	root: string,
	files: Record<string, Buffer>,
): Promise<string[]> {
	const stale: string[] = []

	for (const [path, content] of Object.entries(files)) {
		const file = join(root, path)
		const isCurrent =
			existsSync(file) && (await isSameImage(readFileSync(file), content))

		if (!isCurrent) {
			stale.push(path)
		}
	}

	return stale
}

/** Writes only what changed, and answers which. */
export async function writeIcons(
	root: string,
	files: Record<string, Buffer>,
): Promise<string[]> {
	const stale = await staleIcons(root, files)

	for (const path of stale) {
		writeFile(root, path, files[path] ?? '')
	}

	return stale
}
