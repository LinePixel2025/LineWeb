# LineWeb Client 协作说明

React 19 + Vite 6 + TypeScript。Apple 风格使用纯 CSS 令牌，不引入 Tailwind。

## 当前页面

- 首页、登录、注册、SSO
- 文章列表/详情、自定义页面、科学计算器
- 个人资料、数字健康、应用中心
- 网页反代与授权确认
- 管理端：文章、评论、页面、公告、用户、设备、功能开关、AI 助手、OAuth 应用、更新托管、网页反代和个人空间

已删除的页面、Context、组件、API client、类型和整块样式不得恢复：游戏/经济/宠物/搜打撤、聊天/XMPP/独立 AI 对话、网盘、阅读器、音乐。

## 入口

- `src/App.tsx`：Provider 与路由。当前 Provider 只有 Auth、Feature、Theme 及路由级 QueryClient。
- `src/components/Layout.tsx`：主站外壳、公告与反代沉浸布局。
- `src/components/Header.tsx` / `Sidebar.tsx`：保留功能导航与基础明暗主题。
- `src/contexts/ThemeContext.tsx`：只负责 `light | dark | auto`，不连接付费主题服务。
- `src/lib/features.ts`：与服务端一致的 8 个开关。
- `src/lib/permissions.ts` / `appScopes.ts`：服务端镜像，测试会直接读取服务端源码比对。

## 验证

```bash
npm test
npm run build
npx tsc -b --pretty false
```

`vitest.config.ts` 只包含 `src/**` 测试，排除 `.e2e-tmp` 历史副本。

## 样式

- `styles/globals.css` 只导入当前模块样式。
- 被删功能对应的独立 CSS 文件已删除。
- 不要重新引入 `three`、`react-virtuoso`、CodeMirror 或已删模块的前端依赖。
- 头像上传进度使用通用 `.gh-crop-upload-progress-*`，不要恢复网盘类名。
