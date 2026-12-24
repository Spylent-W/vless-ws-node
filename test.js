const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { once, on } = require('node:events')
const net = require('node:net')
const WebSocket = require('ws')
const UUID = randomUUID(), token = randomUUID()
Object.assign(process.env, { UUID, SUB_TOKEN: token, US_HOST: 'us.example.com', SG_HOST: 'sg.example.com' })
const server = require('./server')

async function test() {
  const base = 'http://127.0.0.1:8080'
  assert.equal(await (await fetch(base)).text(), 'ok')
  assert.equal((await fetch(base + '/sub')).status, 404)
  const sub = await (await fetch(base + '/sub?token=' + token)).text()
  const links = Buffer.from(sub, 'base64').toString().split('\n').map(x => new URL(x))
  assert.equal(links.length, 2)
  links.forEach((url, i) => {
    assert.equal(url.protocol, 'vless:')
    assert.equal(url.username, UUID)
    assert.equal(url.host, ['us.example.com:443', 'sg.example.com:443'][i])
    assert.equal(decodeURIComponent(url.hash.slice(1)), ['美国加利福尼亚机房', '新加坡机房'][i])
    assert.deepEqual(Object.fromEntries(url.searchParams), { encryption: 'none', security: 'tls', type: 'ws', path: '/ws', host: url.hostname, sni: url.hostname })
  })
  console.log('HTTP and both subscription links passed')
  const id = Buffer.from(UUID.replaceAll('-', ''), 'hex')
  async function connect(key, address) {
    const ws = new WebSocket('ws://127.0.0.1:8080/ws')
    await once(ws, 'open')
    ws.send(Buffer.from([0, ...key, 0, 1, 0, 80, 1]))
    ws.send(Buffer.from([...address, 65]))
    return ws
  }
  await once(await connect(Buffer.alloc(16), [1,1,1,1]), 'close')
  await once(await connect(id, [127,0,0,1]), 'close')
  const echo = net.createServer(s => s.pipe(s)).listen(0, '127.0.0.1')
  await once(echo, 'listening')
  const original = net.connect
  net.connect = (port, host, cb) => host === '1.1.1.1' ? original(echo.address().port, '127.0.0.1', cb) : original(port, host, cb)
  const ws = await connect(id, [1,1,1,1])
  const messages = on(ws, 'message')
  assert.deepEqual((await messages.next()).value[0], Buffer.from([0,0]))
  assert.equal((await messages.next()).value[0].toString(), 'A')
  ws.send(Buffer.from('hello'))
  assert.equal((await messages.next()).value[0].toString(), 'hello')
  ws.close()
  await once(ws, 'close')
  net.connect = original
  echo.close()
  server.close()
  console.log('Invalid credentials, loopback rejection and local TCP echo passed')
}
setTimeout(() => process.exit(1), 8000).unref()
test()
