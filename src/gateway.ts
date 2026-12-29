import { createHash } from 'node:crypto'
import {
	createServer,
	type IncomingHttpHeaders,
	type IncomingMessage,
	type Server,
	type ServerResponse,
	request as startRequest,
} from 'node:http'
import { connect } from 'node:net'
import type { Duplex } from 'node:stream'
import { text } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'

import type { Variables } from './config.js'
import { isThisMachine } from './local-address.js'
import { Problem } from './problem.js'

const STATUS_PATH = '/_gateway'
const REALTIME_PATH = '/event/realtime'
const REWRITTEN = [
	'API_URL',
	'AUTH_APP_URL',
	'STORAGE_ENDPOINT',
	'CDN_BASE_URL',
]
// Only what sends and reads a file. The emulator picks the AWS service by a header: the others do not pass.
const STORAGE_HEADERS = [
	'accept',
	'content-length',
	'content-type',
	'if-modified-since',
	'if-none-match',
	'range',
	'transfer-encoding',
]

export type Destinations = {
	api?: URL
	auth?: URL
	bucket?: string
	/** This machine's addresses the answers carry, which the app reaches only through here. */
	origins: string[]
	/** Where the API publishes the open files. */
	photos?: URL
	realtime?: URL
	storage?: URL
}

type Route = {
	headers: IncomingHttpHeaders
	isRewritten: boolean
	origin: URL
}

function localUrl(variables: Variables, name: string): URL | undefined {
	const value = variables[name]?.trim() ?? ''

	if (!isThisMachine(value)) {
		return undefined
	}

	const url = new URL(value)

	if (url.protocol !== 'http:') {
		throw new Problem(`${name} is on this machine: use http.`)
	}

	return url
}

/** What answers on this machine. An address from outside stays as it is in the app and never comes through here. */
export function destinationsOf(variables: Variables): Destinations {
	return {
		api: localUrl(variables, 'API_URL'),
		auth: localUrl(variables, 'AUTH_APP_URL'),
		bucket: variables.BUCKET_NAME?.trim(),
		origins: [
			...new Set(
				REWRITTEN.flatMap((name) => localUrl(variables, name)?.origin ?? []),
			),
		],
		photos: localUrl(variables, 'CDN_BASE_URL'),
		realtime: localUrl(variables, 'REALTIME_EVENTS_ENDPOINT'),
		storage: localUrl(variables, 'STORAGE_ENDPOINT'),
	}
}

function storageRoute(
	request: IncomingMessage,
	path: string,
	{ bucket, storage }: Destinations,
): Route | undefined {
	// A hidden slash (`%2f`) could become another path inside the emulator.
	if (storage === undefined || /%(?:2f|5c)/iu.test(path)) {
		return undefined
	}

	const key = path.slice(`/${bucket}/`.length)
	const isRead = request.method === 'GET' || request.method === 'HEAD'
	const isForm =
		request.method === 'POST' &&
		/^multipart\/form-data/iu.test(request.headers['content-type'] ?? '')

	if (key === '' ? !isForm : !isRead) {
		return undefined
	}

	return {
		headers: Object.fromEntries(
			Object.entries(request.headers).filter(([name]) =>
				STORAGE_HEADERS.includes(name),
			),
		),
		isRewritten: false,
		origin: storage,
	}
}

function routeOf(
	request: IncomingMessage,
	destinations: Destinations,
): Route | undefined {
	const { api, auth, bucket } = destinations
	const [path = ''] = (request.url ?? '').split('?')

	// `..`, `//` and a whole address read otherwise at the destination: only a path already normal passes.
	if (URL.parse(path, 'http://gateway')?.pathname !== path) {
		return undefined
	}

	if (bucket && (path === `/${bucket}` || path.startsWith(`/${bucket}/`))) {
		return storageRoute(request, path, destinations)
	}

	const headers = {
		...request.headers,
		'accept-encoding': 'identity',
	}

	if (path.startsWith('/api/')) {
		return (
			api && {
				headers,
				isRewritten: true,
				origin: api,
			}
		)
	}

	// The sign-in site only hands out pages; what takes data is the API.
	return auth && request.method === 'GET'
		? {
				headers,
				isRewritten: true,
				origin: auth,
			}
		: undefined
}

/** A request's address changes: going, what the app gives back to the API; coming, what the API hands the app. */
type Translation = {
	incoming: (text: string) => string
	outgoing: (text: string) => string
}

function translationOf(
	gateway: string,
	{ origins, photos }: Destinations,
): Translation {
	// Who edits a record sends back the address of the photo that stays, and the API takes only its own.
	const own = `${gateway}${photos?.pathname}`
	const escaped = (value: string) => value.replaceAll('/', '\\/')

	return {
		incoming: (content) =>
			photos === undefined
				? content
				: content
						.replaceAll(own, photos.href)
						// Swift's encoder writes `\/`.
						.replaceAll(escaped(own), escaped(photos.href)),
		outgoing: (content) =>
			origins.reduce(
				(current, origin) => current.replaceAll(origin, gateway),
				content,
			),
	}
}

function isJson({ 'content-type': type = '' }: IncomingHttpHeaders): boolean {
	return /\bjson\b/u.test(type)
}

async function answer(
	upstream: IncomingMessage,
	response: ServerResponse,
	route: Route,
	translation: Translation,
): Promise<void> {
	const { headers, statusCode = 502 } = upstream

	if (!route.isRewritten || !isJson(headers)) {
		response.writeHead(statusCode, headers)
		await pipeline(upstream, response)

		return
	}

	const body = Buffer.from(translation.outgoing(await text(upstream)))
	const { 'transfer-encoding': _, ...kept } = headers

	response.writeHead(statusCode, {
		...kept,
		// A HEAD comes with no body: the length is the one the destination told.
		...(body.length > 0 && {
			'content-length': body.length,
		}),
	})
	response.end(body)
}

/** The destination's name goes in the Host: a named local proxy picks the app by it, and a file's signature holds it. */
function forward(
	request: IncomingMessage,
	response: ServerResponse,
	route: Route,
	translation: Translation,
): void {
	const upstream = startRequest(
		{
			headers: {
				...route.headers,
				host: route.origin.host,
			},
			host: '127.0.0.1',
			method: request.method,
			path: request.url,
			port: route.origin.port || 80,
		},
		(received) => {
			answer(received, response, route, translation).catch(() =>
				response.destroy(),
			)
		},
	)

	// A connection cut arrives cut at the app: it is how a scenario plays a lost network.
	upstream.on('error', () => response.destroy())
	response.on('close', () => upstream.destroy())

	if (!route.isRewritten || !isJson(request.headers)) {
		request.pipe(upstream)

		return
	}

	text(request).then(
		(sent) => {
			const body = Buffer.from(translation.incoming(sent))

			upstream.removeHeader('transfer-encoding')
			upstream.setHeader('content-length', body.length)
			upstream.end(body)
		},
		() => upstream.destroy(),
	)
}

function forwardRealtime(
	request: IncomingMessage,
	socket: Duplex,
	head: Buffer,
	realtime: URL | undefined,
): void {
	// Publishing is at this address too, by POST: only listening passes.
	if (realtime === undefined || request.url !== REALTIME_PATH) {
		socket.destroy()

		return
	}

	const lines = Object.entries({
		...request.headers,
		host: realtime.host,
	}).map(([name, value]) => `${name}: ${value}`)
	const upstream = connect(Number(realtime.port || 80), '127.0.0.1', () => {
		upstream.write(
			`GET ${REALTIME_PATH} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`,
		)
		upstream.write(head)
		upstream.pipe(socket).pipe(upstream)
	})

	upstream.on('error', () => socket.destroy())
	socket.on('error', () => upstream.destroy())
}

/** Tells two gateways apart without telling the network where they lead. */
function fingerprintOf(destinations: Destinations): string {
	return createHash('sha256').update(JSON.stringify(destinations)).digest('hex')
}

export function createGateway(destinations: Destinations): Server {
	const server = createServer((request, response) => {
		if (request.url === STATUS_PATH) {
			response.end(fingerprintOf(destinations))

			return
		}

		const route = routeOf(request, destinations)

		if (route === undefined) {
			response.writeHead(404).end()

			return
		}

		// The address the request came by, which is the one the app knows.
		const { localAddress, localPort } = request.socket

		forward(
			request,
			response,
			route,
			translationOf(`http://${localAddress}:${localPort}`, destinations),
		)
	})

	server.on('upgrade', (request, socket, head) =>
		forwardRealtime(request, socket, head, destinations.realtime),
	)

	return server
}

async function isOpen(
	origin: string,
	destinations: Destinations,
): Promise<boolean> {
	try {
		const status = await fetch(`${origin}${STATUS_PATH}`)

		return (await status.text()) === fingerprintOf(destinations)
	} catch {
		// Another program, which does not even speak HTTP, is on the port.
		return false
	}
}

/**
 * Answers the apps at the machine's network address, and only there. One another command already opened, for the
 * same destinations, serves: it answers `false`.
 */
export async function openGateway(
	origin: string,
	destinations: Destinations,
): Promise<boolean> {
	const { hostname, port } = new URL(origin)
	const server = createGateway(destinations)

	try {
		await new Promise<void>((resolve, reject) => {
			server.once('error', reject)
			server.listen(Number(port), hostname, resolve)
		})

		return true
	} catch (error) {
		const isTaken =
			error instanceof Error && 'code' in error && error.code === 'EADDRINUSE'

		if (!isTaken) {
			throw error
		}

		const isSameGateway = await isOpen(origin, destinations)

		if (isSameGateway) {
			return false
		}

		throw new Problem(
			`${origin} is already open for other addresses: close the other command.`,
		)
	}
}
