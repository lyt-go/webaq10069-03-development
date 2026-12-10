import { fileURLToPath, URL } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

// ===== 实际传输对照中间件 =====
// 压缩实验页的「实际传输对照」需要同一构建的脚本走 gzip / 不压缩两次真实下载。
// GET /__transfer__/fetch?path=/assets/xxx.js&mode=identity|gzip[&hold=KEY]
//   - identity：原样字节，Content-Encoding: identity
//   - gzip：gzip 字节，Content-Encoding: gzip
//   - 带 hold 时先回响应头，正文挂起，直到 GET /__transfer__/release?key=KEY 放行
// dev server 从源码目录取文件，preview 从构建产物 dist 取文件。

type HoldEntry = { res: ServerResponse; body: Buffer; timer: NodeJS.Timeout }

const transferHolds = new Map<string, Set<HoldEntry>>()

function dropHold(key: string, entry: HoldEntry): void {
  const set = transferHolds.get(key)
  if (!set) return
  set.delete(entry)
  if (!set.size) transferHolds.delete(key)
}

function releaseHolds(key: string): number {
  const set = transferHolds.get(key)
  if (!set || !set.size) return 0
  const entries = [...set]
  transferHolds.delete(key)
  for (const entry of entries) {
    clearTimeout(entry.timer)
    try {
      entry.res.end(entry.body)
    } catch {
      /* 连接可能已断开 */
    }
  }
  return entries.length
}

function sendTransferJson(res: ServerResponse, status: number, data: Record<string, unknown>): void {
  const body = JSON.stringify(data)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(body)
}

const TRANSFER_FILE_RE = /\.(m?js|cjs|ts|css)$/i

function handleTransferRequest(req: IncomingMessage, res: ServerResponse, baseDir: string): boolean {
  const url = new URL(req.url ?? '/', 'http://transfer.lab')
  if (url.pathname === '/__transfer__/release') {
    const key = url.searchParams.get('key') ?? ''
    const released = key ? releaseHolds(key) : 0
    if (!released) {
      sendTransferJson(res, 404, { ok: false, message: '没有等待放行的传输' })
    } else {
      sendTransferJson(res, 200, { ok: true, released })
    }
    return true
  }
  if (url.pathname !== '/__transfer__/fetch') return false

  const reqPath = url.searchParams.get('path') ?? ''
  const mode = url.searchParams.get('mode') === 'gzip' ? 'gzip' : 'identity'
  const holdKey = url.searchParams.get('hold') ?? ''
  const segments = reqPath.split('/').filter(Boolean)
  if (!reqPath.startsWith('/') || segments.some((seg) => seg === '..') || !TRANSFER_FILE_RE.test(reqPath)) {
    sendTransferJson(res, 400, { ok: false, message: '非法的脚本路径' })
    return true
  }
  const filePath = path.resolve(baseDir, `.${path.posix.normalize(reqPath)}`)
  if (filePath !== baseDir && !filePath.startsWith(baseDir + path.sep)) {
    sendTransferJson(res, 403, { ok: false, message: '路径超出可访问范围' })
    return true
  }
  fs.readFile(filePath, (err, content) => {
    if (err) {
      sendTransferJson(res, 404, { ok: false, message: `找不到脚本 ${reqPath}` })
      return
    }
    const body = mode === 'gzip' ? gzipSync(content) : content
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Content-Encoding': mode,
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Transfer-Mode': mode,
    })
    res.flushHeaders()
    if (!holdKey) {
      res.end(body)
      return
    }
    // 挂起正文：响应头已发出，等 /__transfer__/release 放行（超时自动放行，避免泄漏）
    const entry: HoldEntry = {
      res,
      body,
      timer: setTimeout(() => {
        dropHold(holdKey, entry)
        try {
          res.end(body)
        } catch {
          /* 连接可能已断开 */
        }
      }, 120_000),
    }
    let set = transferHolds.get(holdKey)
    if (!set) {
      set = new Set()
      transferHolds.set(holdKey, set)
    }
    set.add(entry)
    res.on('close', () => {
      clearTimeout(entry.timer)
      dropHold(holdKey, entry)
    })
  })
  return true
}

function transferLabPlugin(): Plugin {
  let outDir = fileURLToPath(new URL('./dist', import.meta.url))
  return {
    name: 'chunk-station-transfer-lab',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    configureServer(server) {
      const root = server.config.root
      server.middlewares.use((req, res, next) => {
        if (!handleTransferRequest(req, res, root)) next()
      })
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!handleTransferRequest(req, res, outDir)) next()
      })
    },
  }
}

// 各页面从本地数据服务读取记录，入口位于 src/api/local-service.ts。
export default defineConfig({
  plugins: [vue(), transferLabPlugin()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    // 关掉自动打开页面：起服务时只打印地址，不拉起浏览器
    open: false,
    strictPort: false,
  },
  build: {
    outDir: 'dist',
    rollupOptions: { input: { app: 'index.html', desk: 'desk.html' } },
    sourcemap: false,
  },
})
