import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const requireClient = createRequire(new URL('../../client/package.json', import.meta.url))
import { pathToFileURL } from 'node:url'
const { marked } = await import(pathToFileURL(requireClient.resolve('marked')))
const base = 'https://120.24.223.65/docs/'
const out = new URL('manual/', import.meta.url)
mkdirSync(out, {recursive:true})
const chapters = [
  ['service-guide','接入路线与服务清单'],
  ['cli-guide','CLI 上手教程'],
  ['cli-agent','CLI 自动化与 Agent'],
  ['lineweb-service-onboarding','网关与门户'],
  ['oidc-sso','统一登录 OIDC'],
  ['app-auth-api','业务授权 OAuth'],
  ['digital-health-app','数字健康'],
  ['app-updates','应用更新']
]
let index = '# LineWeb 服务接入手册\n\n[Markdown 全文]('+base+'llms-full.txt)\n\n'
let full = '', body = '', nav = ''
for (const [id,label] of chapters) {
  let md = readFileSync(new URL('../../docs/'+id+'.md',import.meta.url),'utf8').replace(/^\uFEFF/,'').replaceAll('\r','')
  // Publish only integration instructions, excluding host administration.
  if (id === 'lineweb-service-onboarding') {
    md = md.replace(/### ECS 发布顺序[^]*?(?=## 9\.)/, '### ECS 发布顺序\n\n先部署应用并检查回源，再由网关维护者同步线上核心文件、审阅差异、登记路由和目录、备份并校验配置后发布。失败时恢复网关备份，单独回滚应用。仓库操作步骤见 `docs/lineweb-service-onboarding.md` 第 8 节。\n\n')
  }
  if (id === 'app-auth-api') {
    md = md.split('\n')[0]+'\n\n示例使用本地 Vite 入口。生产请换成 `https://120.24.223.65` 并登记真实回调。\n\n'+md.slice(md.indexOf('## 3. 第一步'),md.indexOf('## 12. 客户端'))+md.slice(md.indexOf('## 13. 安全'),md.indexOf('## 14. 接入'))
    md = md.replace('[13. 安全建议](#13-安全建议)','第 13 节')
  }
  if (id === 'oidc-sso') md = md.replace(/## 5\. 部署与运维[^]*?(?=## 6\.)/,'## 5. 部署检查\n\n核对外部 issuer 与发现文档，确认回调地址包含公开路径前缀。不要读取其他服务的同源存储。\n\n')
  if (id === 'app-updates') md = md.split('Compose 复用')[0]
  md = md.replace(/\[([^\]]+)\]\(([^)]+)\)/g,(all,title,url)=>{
    if (/^https:/.test(url)) return all
    const target = url.replace(/^\.\//,'').split('#')[0].replace(/\.md$/,'')
    return chapters.some(([key])=>key===target) ? '['+title+']('+base+'#'+target+')' : title+'（仓库 `'+url.replace(/^\.\.\//,'').replace(/^\.\//,'docs/')+'`）'
  })
  full += md.trim()+'\n\n---\n\n'
  index += '- ['+label+']('+base+'#'+id+')\n'
  let n = 0, links = ''
  marked.use({renderer:{
    html({text}) { return text.replaceAll('<','&lt;') }
  }})
  const html = marked.parse(md).replaceAll('href="'+base+'#','href="#').replace(/<h2>(.*?)<\/h2>/g,(_,title)=>{
    const key = id+'-'+(++n)
    links += '<a href="#'+key+'">'+title+'</a>'
    return '<h2 id="'+key+'">'+title+'</h2>'
  })
  if (!n || /<(script|iframe|object|form)\b/i.test(html)) throw Error(id)
  nav += '<a href="#'+id+'">'+label+'</a>'
  body += '<article id="'+id+'">'+html.replace('</h1>','</h1><div class="topics">'+links+'</div>')+'</article>'
}
const css = readFileSync(new URL('manual.css',import.meta.url),'utf8')
const page = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>服务接入手册 · LineWeb</title><style>'+css+'</style><body><header><a href="/">← LineWeb</a><a href="llms.txt">Agent 索引</a><a href="llms-full.txt">Markdown 全文 ↗</a></header><main><nav><b>服务接入手册</b>'+nav+'<small>使用浏览器查找搜索全文</small></nav><section>'+body+'</section></main><a class="top" href="#" aria-label="返回顶部">↑</a></body></html>'
for(const [,hash] of page.matchAll(/href="#([^"]+)"/g)) if(!page.includes('id="'+hash+'"')) throw Error(hash)
for(const [name,data] of Object.entries({'index.html':page,'llms.txt':index,'llms-full.txt':full})) writeFileSync(new URL(name,out),data)
