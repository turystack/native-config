import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { type AddressInfo, connect } from 'node:net'
import { text } from 'node:stream/consumers'

import { expect, it, onTestFinished } from 'vitest'

import { createGateway, destinationsOf, openGateway } from './gateway.js'

async function listen(server: Server): Promise<string> {
	server.listen(0, '127.0.0.1')
	await once(server, 'listening')
	onTestFinished(() => {
		server.closeAllConnections()
		server.close()
	})

	return `127.0.0.1:${(server.address() as AddressInfo).port}`
}

/** A destination that tells what it got: its name, the path, the headers and the body. */
async function destination(name: string, extra: object = {}) {
	const server = createServer(async (request, response) => {
		response.setHeader('content-type', 'application/json')
		response.end(
			JSON.stringify({
				body: await text(request),
				headers: request.headers,
				name,
				path: request.url,
				...extra,
			}),
		)
	})

	server.on('upgrade', (request, socket) => {
		socket.end(
			`HTTP/1.1 101 Switching Protocols\r\nx-host: ${request.headers.host}\r\n\r\n`,
		)
	})

	return listen(server)
}

async function open() {
	const storage = await destination('storage')
	const api = await destination('api', {
		url: `http://${storage}/photos/a.png?X-Amz-Signature=1`,
	})
	const auth = await destination('auth')
	const realtime = await destination('realtime')
	const address = await listen(
		createGateway(
			destinationsOf({
				API_URL: `http://api.acme.localhost:${api.split(':')[1]}`,
				AUTH_APP_URL: `http://${auth}`,
				BUCKET_NAME: 'photos',
				CDN_BASE_URL: `http://${storage}/photos`,
				REALTIME_EVENTS_ENDPOINT: `http://${realtime}/event`,
				STORAGE_ENDPOINT: `http://${storage}`,
			}),
		),
	)

	return {
		address,
		api,
		get: async (path: string, init?: RequestInit) =>
			(await fetch(`http://${address}${path}`, init)).json() as Promise<{
				body: string
				headers: Record<string, string>
				name: string
				path: string
				url: string
			}>,
		storage,
	}
}

/** Without `fetch`, which tidies the path before sending. */
async function rawStatus(address: string, lines: string[]): Promise<string> {
	const socket = connect(Number(address.split(':')[1]), '127.0.0.1')

	socket.write(
		`${lines.join('\r\n')}\r\nHost: ${address}\r\nConnection: close\r\n\r\n`,
	)

	return (await text(socket)).split('\r\n')[0] ?? ''
}

it('gives the API its own name, and hands a signed file back through here', async () => {
	const { address, api, get } = await open()
	const answer = await get('/api/v1/a?b=1', {
		body: 'body',
		headers: {
			authorization: 'Bearer x',
		},
		method: 'POST',
	})

	expect(answer.name).toBe('api')
	expect(answer.path).toBe('/api/v1/a?b=1')
	expect(answer.body).toBe('body')
	expect(answer.headers.authorization).toBe('Bearer x')
	expect(answer.headers.host).toBe(`api.acme.localhost:${api.split(':')[1]}`)
	expect(answer.url).toBe(`http://${address}/photos/a.png?X-Amz-Signature=1`)
})

it('gives the API back its own address for the photo the app returns', async () => {
	const received: string[] = []
	const api = await listen(
		createServer(async (request, response) => {
			received.push(await text(request))
			response.end()
		}),
	)
	const address = await listen(
		createGateway(
			destinationsOf({
				API_URL: `http://${api}`,
				CDN_BASE_URL: 'http://127.0.0.1:38921/photos',
			}),
		),
	)

	for (const photo of [
		`http://${address}/photos/ação.png`,
		`http:\\/\\/${address}\\/photos\\/a.png`,
		'https://example.com/photos/a.png',
	]) {
		await fetch(`http://${address}/api/v1/a`, {
			body: `["${photo}"]`,
			headers: {
				'content-type': 'application/json',
			},
			method: 'PATCH',
		})
	}

	expect(received).toEqual([
		'["http://127.0.0.1:38921/photos/ação.png"]',
		'["http:\\/\\/127.0.0.1:38921\\/photos\\/a.png"]',
		'["https://example.com/photos/a.png"]',
	])
})

it('asks for a file with the signed Host and none of the headers that pick another service', async () => {
	const { get, storage } = await open()
	const read = await get('/photos/a.png?X-Amz-Signature=1', {
		headers: {
			authorization: 'AWS4-HMAC-SHA256 x',
			range: 'bytes=0-1',
			'x-amz-target': 'AmazonSSM.GetParameter',
		},
	})

	expect(read.name).toBe('storage')
	expect(read.path).toBe('/photos/a.png?X-Amz-Signature=1')
	expect(read.headers.host).toBe(storage)
	expect(read.headers.range).toBe('bytes=0-1')
	expect(read.headers.authorization).toBe(undefined)
	expect(read.headers['x-amz-target']).toBe(undefined)

	const form = new FormData()

	form.set('key', 'a.png')
	expect(
		(
			await get('/photos', {
				body: form,
				method: 'POST',
			})
		).body,
	).toMatch(/name="key"/u)
})

it('lets through only the app’s bucket of the emulator', async () => {
	const { address } = await open()

	for (const request of [
		'GET /photos',
		'GET /photos/?list-type=2',
		'PUT /photos/a.png',
		'DELETE /photos/a.png',
		'POST /photos',
		'GET /photos/../_aws/ses',
		'GET /photos/%2e%2e/_aws/ses',
		'GET /photos/..%2f_aws/ses',
		'GET //photos/a.png',
		'POST /',
		'POST /event',
	]) {
		expect(
			await rawStatus(address, [
				`${request} HTTP/1.1`,
			]),
			request,
		).toMatch(/404/u)
	}
})

it('sends another service’s path to the sign-in, never to the emulator', async () => {
	const { get } = await open()

	expect((await get('/_aws/ses')).name).toBe('auth')
	expect((await get('/another-bucket/a.png')).name).toBe('auth')
})

it('lets through only listening of realtime', async () => {
	const { address } = await open()
	const upgrade = [
		'Connection: Upgrade',
		'Upgrade: websocket',
	]

	expect(
		await rawStatus(address, [
			'GET /event/realtime HTTP/1.1',
			...upgrade,
		]),
	).toMatch(/101/u)
	expect(
		await rawStatus(address, [
			'GET /_aws/ses HTTP/1.1',
			...upgrade,
		]),
	).toBe('')
})

it('cuts the app’s connection when the destination cuts its own', async () => {
	const api = await listen(createServer((request) => request.socket.destroy()))
	const gateway = await listen(
		createGateway(
			destinationsOf({
				API_URL: `http://${api}`,
			}),
		),
	)

	await expect(fetch(`http://${gateway}/api/v1/a`)).rejects.toThrow()
})

it('leaves an address from outside alone', () => {
	const { api, origins } = destinationsOf({
		API_URL: 'https://api.example.com',
		CDN_BASE_URL: 'http://127.0.0.1:38921/photos',
		STORAGE_ENDPOINT: 'http://127.0.0.1:38921',
	})

	expect(api).toBe(undefined)
	expect(origins).toEqual([
		'http://127.0.0.1:38921',
	])
})

it('uses the gateway another command opened for the same addresses, and refuses another’s', async () => {
	const here = destinationsOf({
		API_URL: 'http://localhost:3000',
	})
	const taken = `http://${await listen(createGateway(here))}`

	expect(await openGateway(taken, here)).toBe(false)
	await expect(
		openGateway(
			taken,
			destinationsOf({
				API_URL: 'http://localhost:4000',
			}),
		),
	).rejects.toThrow('is already open for other addresses')

	const status = await (await fetch(`${taken}/_gateway`)).text()

	expect(status).not.toContain('localhost')
})

it('says so when the port is another program’s, or the address is not this machine’s', async () => {
	const other = `http://${await listen(createServer((request) => request.socket.destroy()))}`

	await expect(openGateway(other, destinationsOf({}))).rejects.toThrow(
		'is already open for other addresses',
	)
	await expect(
		openGateway('http://192.0.2.1:38930', destinationsOf({})),
	).rejects.toThrow('EADDRNOTAVAIL')
})

it('refuses a local address in https: the app would not trust it', () => {
	expect(() =>
		destinationsOf({
			API_URL: 'https://localhost:3000',
		}),
	).toThrow('API_URL is on this machine: use http.')
})
