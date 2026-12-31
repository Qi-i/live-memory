# Supabase 配置指南

Supabase 在Live Memory（现场记）里有两种用途：

| 角色 | 需要做什么 | 保存什么 |
| --- | --- | --- |
| 普通用户 | 建立自己的个人档案项目 | 演出记录、票根、座位图和照片 |
| 站点维护者 | 建立 Live Memory 账号项目 | 登录、联系邮箱、账号资料、偏好、个人云端配置和文字备份 |

只使用公开站点时，先看“普通用户”一节。只有 Fork 仓库并发布自己的站点时，才需要配置“站点维护者”一节。

## 普通用户：建立个人档案项目

### 1. 创建项目

1. 打开 [Supabase Projects](https://supabase.com/dashboard/projects)。
2. 登录后点击 `New project`。
3. 项目名填写 `live-memory` 或自定义名称。
4. 设置数据库密码并妥善保存。该密码只用于 Supabase 后台，不填入 Live Memory。
5. 等待项目创建完成。

### 2. 建立数据表和图片空间

在项目左侧打开 `SQL Editor`，点击 `New query`。打开下面这个文件，复制完整内容并运行：

```text
supabase/migrations/005_passkey_cloud_sync.sql
```

完成后检查：

- `Table Editor` 中有 `echo_passkey_records`、`echo_passkey_media_assets`。
- `Storage` 中有 `echo-media`，并且不是 Public。
- 每张表的 RLS 状态为 Enabled。

### 3. 获取连接信息

打开 `Project Settings > API`，找到：

- `Project URL`：填入应用的“Supabase 项目地址”。
- `anon key` 或 `publishable key`：填入“公开连接密钥”。

不要填写数据库密码、`service_role`、Secret key 或 GitHub Client Secret。

### 4. 连接个人云端

个人档案项目不需要设置邮件登录。公开站点中，如果你已经登录 Live Memory 账号，页面会用当前账号生成个人云端连接钥匙，不会再次要求输入密码。没有账号服务的自部署版本，才会用“用户名 + 档案密码 + Supabase 项目地址”生成连接钥匙。

回到 Live Memory：

1. 打开 `设置 > 数据保存位置`。
2. 选择 `Supabase 完整同步`。
3. 粘贴项目地址和公开连接密钥。
4. 选择是否开启“同步图片”。
5. 如果页面显示已登录账号，直接点击“连接个人云端”。如果页面要求档案密码，请输入一个自己记得住的密码。

档案密码不是 Supabase 后台数据库密码，也不是 Live Memory 备用邮箱。只有无账号服务的自部署版本才需要它；公开站点登录账号后不需要重复输入。项目地址、公开连接密钥、图片空间名称和同步偏好会保存到你的 Live Memory 账号，换设备登录同一个账号后会自动恢复。

### 5. 上传现有档案

如果 25 条记录仍显示在本地开发地址，而公开站点只有 3 条示例，先在原页面导出完整 JSON，再到公开站点导入。两个网址使用不同的浏览器存储，数据不会自动搬过去。

1. 在能看到 25 条记录的页面打开 `备份`，导出完整 JSON。
2. 在准备长期使用的站点导入这份 JSON，并确认记录数量。
3. 回到设置页点击“上传到我的云端”。
4. 在 `Table Editor > echo_passkey_records` 检查有 25 条记录。
5. 开启图片同步时，在 `Storage > echo-media` 检查以同步钥匙开头的目录。

GitHub 仓库只包含 3 条演示记录。导入的 25 条记录先进入当前浏览器，上传后进入你自己的 Supabase，其他账号无法读取。

另一台设备恢复时，先登录同一个 Live Memory 账号。页面会自动恢复昵称头像、显示偏好和个人 Supabase 项目配置；看到“个人云端已连接”后，点击“从云端恢复到本机”。如果项目配置为空，说明旧账号项目还没运行 `006_account_preferences.sql` 或之前没有保存过连接设置。

## 站点维护者：建立账号项目

账号项目承载 Live Memory 登录、账号资料、显示偏好、个人云端配置、联系邮箱和文字备份。普通用户不需要自己配置这一节。

1. 创建独立 Supabase 项目。
2. 按顺序运行七个 migration。
3. 在 `Authentication > Providers > Email` 开启邮箱登录，并关闭 Confirm Email。Live Memory 用用户名生成登录邮箱；备用邮箱是联系信息，不等同于已经验证的邮箱控制权。
4. 在 `Authentication > URL Configuration` 设置站点 URL，并加入生产与本地跳转地址。
5. 在项目的 Auth 设置中将最短密码长度设为 8。
6. 将 Project URL 和 publishable key 写入部署环境的 `VITE_ACCOUNT_SUPABASE_URL`、`VITE_ACCOUNT_SUPABASE_ANON_KEY`。

账号项目应按顺序运行全部当前账号项目迁移并包含 `029_disable_unverified_account_recovery.sql`，不得止于历史 `007_account_recovery_rpc.sql`。个人档案项目只运行 `005_passkey_cloud_sync.sql`，两类项目不要混用。

### GitHub Pages Variables

在 GitHub 仓库打开：

`Settings > Secrets and variables > Actions > Variables > New repository variable`

添加：

```text
VITE_ACCOUNT_SUPABASE_URL
VITE_ACCOUNT_SUPABASE_ANON_KEY
```

推送一次 `main` 后，部署工作流会把这两项交给 Vite 构建。它们是浏览器公开连接信息，安全边界由数据库访问规则提供。

### GitHub 登录

1. 在账号项目 `Authentication > Sign In / Providers > GitHub` 复制 Callback URL。
2. 在 GitHub `Settings > Developer settings > OAuth Apps` 新建 OAuth App。
3. Homepage URL 填 Live Memory 站点地址。
4. Authorization callback URL 填 Supabase 提供的 Callback URL。
5. 把 GitHub Client ID 和 Client Secret 填回 Supabase GitHub Provider。
6. Client Secret 只留在 Supabase 后台。

## 备用邮箱与个人 Supabase

两者用途不同：

- 备用邮箱：用于账号联系；自助找回密码暂不可用，不能以填写备用邮箱代替验证身份。
- 个人 Supabase：保存演出记录与图片，使用同步钥匙识别自己的档案。

修改个人 Supabase 项目不会改变 Live Memory 备用邮箱。更换备用邮箱也不会自动修改个人档案项目。Live Memory 账号密码不会明文保存；它只用于登录账号。

## 常见问题

### 提示数据表不存在

如果错误里出现 `PGRST205`、`Could not find the table` 或 `echo_passkey_records`，说明当前个人 Supabase 项目还没有成功建立同步表。个人档案项目重新运行 `005_passkey_cloud_sync.sql`。自部署账号项目重新按顺序运行七个 migration，确认每个查询都显示 Success。

### 登录后没有恢复个人 Supabase 配置

自部署账号项目请确认已经运行 `006_account_preferences.sql`。公开站点用户只需在一台设备上登录账号、填写个人 Supabase 并保存连接设置，之后其他设备登录同一账号就会自动带回项目地址、公开连接密钥、图片空间名称和显示偏好。

### 提示账号服务需要更新 007

账号项目必须应用 `029_disable_unverified_account_recovery.sql` 禁用旧恢复路径。它不修改正常账号登录、密码或个人档案。

### `new row violates row-level security policy`

重新点击“连接个人云端”，再执行上传。仍然失败时检查 migration 是否完整运行。

### `Auth session missing`

更新到最新页面后，先在个人 Supabase 项目运行 `005_passkey_cloud_sync.sql`，再重新点击“连接个人云端”。如果是在“账号文字备份”中看到这个提示，请先登录 Live Memory 账号。

### `email rate limit exceeded`

个人档案项目只需要数据表和图片空间。运行 `005_passkey_cloud_sync.sql` 并使用最新版页面后，再重新连接个人云端。

### `Bucket not found`

检查 `Storage` 中是否有 `echo-media`，并确认应用“更多同步设置”中的图片空间名称一致。

### 图片空间增长太快

关闭“同步图片”即可只同步文字。完整图片继续保存在当前设备，并通过完整 JSON 定期备份。也可以只上传海报、票根、座位图和少量现场精选。

### 忘记密码怎么办

暂不支持自助找回密码，请联系维护者。正常密码登录及已绑定 GitHub 登录保持不变。
