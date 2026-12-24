const http = require('node:http')
const net = require('node:net')
const dns = require('node:dns').promises
const { WebSocketServer, createWebSocketStream } = require('ws')
const ip = require('ipaddr.js')

const { UUID, SUB_TOKEN, US_HOST, SG_HOST } = process.env
if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(UUID) || !SUB_TOKEN || SUB_TOKEN.length < 24)
  throw Error('Set UUID and a random SUB_TOKEN of at least 24 characters')
const id = Buffer.from(UUID.replaceAll('-', ''), 'hex')
const nodes = [[US_HOST, '美国加利福尼亚机房'], [SG_HOST, '新加坡机房']]
function link([host, name]) {
  return 'vless://' + UUID + '@' + host + ':443?encryption=none&security=tls&type=ws&path=%2Fws&host=' + host + '&sni=' + host + '#' + encodeURIComponent(name)
}
const server = http.createServer((req, res) => {
  const [path, query] = req.url.split('?')
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  if (path === '/') return res.end('ok')
  if (path !== '/sub' || new URLSearchParams(query).get('token') !== SUB_TOKEN)
    return res.writeHead(404).end()
  if (!US_HOST || !SG_HOST || US_HOST === SG_HOST) return res.writeHead(503).end()
  res.end(Buffer.from(nodes.map(link).join('\n')).toString('base64'))
})

function parse(buf) {
  if (buf.length < 18) return
  if (buf[0] !== 0 || !buf.subarray(1, 17).equals(id)) throw Error('Unauthorized')
  let i = 18 + buf[17]
  if (buf.length < i + 4) return
  if (buf[i++] !== 1) throw Error('Only TCP is supported')
  const port = buf.readUInt16BE(i)
  i += 2
  const type = buf[i++]
  const size = type === 1 ? 4 : type === 3 ? 16 : type === 2 ? buf[i++] : 0
  if (size === undefined || buf.length < i + size) return
  if (!size || !port) throw Error('Invalid destination')
  const bytes = buf.subarray(i, i + size)
  const host = type === 2 ? bytes.toString() : ip.fromByteArray([...bytes]).toString()
  return { host, port, payload: buf.subarray(i + size) }
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1048576 })
wss.on('connection', ws => {
  const stream = createWebSocketStream(ws)
  let socket
  const stop = () => { socket?.destroy(); ws.terminate() }
  const timer = setTimeout(stop, 10000)
  stream.on('error', stop)
  ws.on('close', () => { clearTimeout(timer); socket?.destroy() })
  let header = Buffer.alloc(0)
  stream.on('data', async function read(chunk) {
    try {
      header = Buffer.concat([header, chunk])
      const request = parse(header)
      if (!request) return
      stream.pause()
      stream.off('data', read)
      const { host, port, payload } = request
      const { address } = await dns.lookup(host)
      if (ip.process(address).range() !== 'unicast' || ws.readyState !== ws.OPEN) return stop()
      socket = net.connect(port, address, () => {
        clearTimeout(timer)
        stream.write(Buffer.from([0, 0]))
        socket.write(payload)
        stream.pipe(socket).pipe(stream)
      })
      socket.on('error', stop)
      socket.on('close', () => ws.close())
    } catch { stop() }
  })
})
server.listen(8080, '0.0.0.0')
module.exports = server
