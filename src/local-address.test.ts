import type { NetworkInterfaceInfo } from 'node:os'

import { expect, it } from 'vitest'

import { addressOf, isThisMachine, machineAddress } from './local-address.js'

function card(address: string): NetworkInterfaceInfo[] {
	return [
		{
			address,
			cidr: `${address}/24`,
			family: 'IPv4',
			internal: address.startsWith('127.'),
			mac: '00:00:00:00:00:00',
			netmask: '255.255.255.0',
		},
	]
}

const INTERFACES = {
	bridge100: card('192.168.64.1'),
	en0: card('192.168.0.10'),
	en7: card('10.0.0.5'),
	lo0: card('127.0.0.1'),
	utun4: card('100.64.0.2'),
}

it('tells this machine’s addresses from the others', () => {
	for (const address of [
		'http://localhost:3000',
		'http://127.0.0.1:38921/acme-local',
		'http://api.acme.localhost:1356',
		'ws://[::1]:38924',
	]) {
		expect(isThisMachine(address), address).toBe(true)
	}

	for (const address of [
		'https://api.example.com',
		'https://localhost.example.com',
		'http://192.168.0.10:3000',
		'',
	]) {
		expect(isThisMachine(address), address).toBe(false)
	}
})

it('takes the card the machine leaves by, never a VPN or a container’s bridge', () => {
	expect(addressOf(INTERFACES, '10.0.0.5')).toBe('10.0.0.5')
	expect(addressOf(INTERFACES, '100.64.0.2')).toBe('192.168.0.10')
})

it('takes the address it is told, when it is this machine’s', () => {
	expect(addressOf(INTERFACES, '10.0.0.5', '100.64.0.2')).toBe('100.64.0.2')
	expect(() => addressOf(INTERFACES, '10.0.0.5', '10.9.9.9')).toThrow(
		/MOBILE_HOST_ADDRESS is not an address of this machine: use/u,
	)
})

it('stops with no network, and says what to do', () => {
	expect(() =>
		addressOf(
			{
				lo0: card('127.0.0.1'),
			},
			'',
		),
	).toThrow(/on no network/u)
})

it('asks this machine for its own address', async () => {
	expect(await machineAddress('127.0.0.1')).toBe('127.0.0.1')
})
