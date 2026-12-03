# 棋类联机对战平台（五子棋 / 围棋 / 中国象棋）

基于 **PHP + MySQL 8.0 + TailwindCSS + Font Awesome** 的在线棋类对战平台，目前支持**五子棋、围棋、中国象棋**。
大厅顶部可切换游戏，房间、邀请、观战、人机对战、战绩全部按游戏隔离。

---

## 三种棋

| 游戏 | 棋盘 | 规则要点 | AI |
|---|---|---|---|
| **五子棋** | 15×15 | 横竖斜连成五子即胜 | 原引擎：Negamax + VCF/VCT 威胁搜索 |
| **围棋** | 9 / 13 / 19 路 | 气 / 提子 / 打劫；双方连续弃手后**中国规则数子**（贴目 19 路 7.5、13 路 6.5、9 路 5.5） | 战术启发式（提子 / 救子 / 打吃 / 不填自己的眼） |
| **中国象棋** | 9×10 | 蹩马腿、塞象眼、炮翻山、九宫、将帅照面；**将死与困毙都判负**，棋谱用标准中文记谱 | Alpha-Beta + 子力与位置估值 |

三种棋共用同一套「房间 / 邀请 / 观战 / 聊天 / 战绩」基础设施。
**服务端对每种棋都做权威校验**：客户端只提交走法，服务端从初始局面重放整盘棋来验证，
所以改前端代码也作弊不了（围棋的禁自杀/打劫、象棋的将军与将帅照面都在服务端判）。
前端复用了原 `gomoku.html` 里那套相当强的 AI 引擎（Negamax + VCF/VCT + 胜率评估），
后端只做权威校验（合法性 / 轮次 / 胜负 / 超时），所以既轻量又不会因为网络延迟而变弱。

---

## 功能一览

| 模块 | 说明 |
|---|---|
| **账号系统** | 注册 / 登录 / 登出，密码 `password_hash()` 加盐哈希；**也可以完全不登录**，自动以游客身份开局 |
| **游客升级** | 游客中途注册或登录时，战绩、积分、座位、聊天记录会**自动并入账号** |
| **邀请对战** | 创建房间生成 `#/room/XXXXXX` 邀请链接，好友点开即入座；也支持 6 位房号手动输入 |
| **快速匹配** | 一键寻找大厅里正在等人的公开房间，没有则自动开房等待 |
| **观战模式** | 第三人及以后进入即自动成为观众，可看实时棋局、实时胜率、聊天，观战席人数实时显示 |
| **人机对战** | 简单 / 普通 / 困难 / 大师 四档，AI 在浏览器 Worker 线程里算，界面不卡 |
| **实时胜率** | 每一手之后由本地引擎重算黑/白胜率，带胜率条、走势曲线、必胜手段标签（VCF / VCT / 双四…）与 AI 推荐落点 |
| **胜率热图** | 逐点计算每个可落点的胜率并叠加到棋盘上 |
| **实时同步** | HTTP 长轮询（服务端 120ms 巡检）+ 乐观锁；**自己落子本地立刻生效**，不等服务器往返 |
| **聊天** | 房间内文字聊天 + 系统消息（谁加入了、谁认输了、悔棋请求…），带 3 秒限流 |
| **悔棋** | 玩家对战需对方同意；人机对战即时生效 |
| **判负机制** | 认输 / **一方离开房间立即判负** / 掉线超 45 秒自动判负 / 每步限时超时判负（可选） |
| **房间生命周期** | 等待中离开即销毁；对局结束即关闭；**10 分钟无落子自动关闭**（见下） |
| **战绩统计** | Elo 积分（K=24）、总胜率、人机胜率、连胜纪录、最近 20 局对局记录、排行榜 |

---

## 房间生命周期

房间是**一次性**的：一局对局 = 一个房间，打完就没了。

| 情况 | 行为 |
|---|---|
| 等待中（还没人进来），唯一玩家离开 | **立即销毁房间**，大厅里不再出现 |
| 等待中超过 10 分钟没人来 | 自动关闭（作废，不计战绩） |
| 对局进行中，一方点「离开房间」 | **立即判对方胜**（会弹确认框提醒） |
| 对局进行中，一方关掉页面 | 掉线超过 45 秒**自动判对方胜** |
| 对局进行中，双方都不动了 | 超过 10 分钟没有落子 → 自动关闭（作废，不计战绩） |
| 对局结束（胜/负/和/作废） | 房间立即从所有列表消失，**90 秒后彻底删除** |
| 点击「再来一局」 | **创建一个全新房间**（新房间号），双方自动换色；对手通过旧房间的路标自动跟过来 |

所以「再来一局」之后邀请链接会变，需要重新分享——这是刻意的，避免旧房间堆积。

---

## 目录结构

```
gomoku-online/
├── index.html              前端单页（大厅 + 对局 + 观战，全部在一个页面里）
├── api.php                 接口入口（?action=xxx 路由）
├── install.php             安装向导：建库建表 + 演示数据 + 环境体检
├── check.php               自检页：只读诊断，排查连不上 / 没建表 的问题
├── config.php              数据库与应用配置（当前：MySQL / wzq / wzq）
├── start.bat               Windows 一键启动（MySQL 模式）
├── start-sqlite.bat        Windows 一键启动（SQLite 免数据库模式）
├── .htaccess               Apache 安全规则（保护 lib/ sql/ config.php）
│
├── lib/
│   ├── bootstrap.php       引导：加载配置、错误兜底、初始化 DB
│   ├── db.php              PDO 封装 + 双驱动建表语句生成器 + 自动补列
│   ├── util.php            JSON 输出、Cookie 身份识别（账号 / 游客）、统计计算
│   ├── game.php            房间状态组装、战绩结算、在线状态、生命周期
│   ├── rules.php           多游戏规则分发 + 五子棋规则
│   ├── rules_go.php        围棋规则（气/提子/打劫/数子）
│   ├── rules_chess.php     中国象棋规则（走法/将军/将死/困毙）
│   ├── api_auth.php        注册 / 登录 / 资料 / 我的战绩 / 排行榜
│   └── api_room.php        建房 / 加入 / 落子 / 长轮询 / 聊天 / 悔棋 / 匹配
│
├── assets/
│   ├── engine.js           五子棋 AI 引擎（从原 gomoku.html 提取）
│   ├── games/
│   │   ├── common.js       棋盘几何、木质底纹、棋子绘制等公共部分
│   │   ├── gomoku.js       五子棋：规则 + 渲染 + AI（复用 engine.js）
│   │   ├── go.js           围棋：规则 + 渲染 + 启发式 AI
│   │   └── chess.js        中国象棋：规则 + 渲染 + Alpha-Beta AI + 中文记谱
│   ├── ai-worker.js        Worker：按游戏分发 AI 与胜率评估
│   ├── app.js              前端外壳（大厅 / 房间 / 同步 / 界面）
│   ├── tailwind.css        构建产物（勿手改）
│   ├── src/input.css       Tailwind 源文件
│   └── vendor/fontawesome/ Font Awesome 6.5.2（已本地化）
│
├── sql/
│   ├── schema.mysql.sql    MySQL 8.0 建表语句（由脚本生成，可直接导入）
│   └── schema.sqlite.sql   SQLite 建表语句（本地开发用）
│
└── tests/
    ├── e2e_test.py         接口端到端测试（78 项）
    ├── browser_check.mjs   Edge + CDP 真实渲染测试（32 项，含截图）
    └── dump_schema.php     离线导出建表语句
```

---

## 快速开始

### 0. 一键启动（Windows）

| 脚本 | 用途 |
|---|---|
| **`start.bat`** | 用 `config.php` 里的配置启动（**MySQL 模式**）。会自动定位 PHP、指好扩展目录、检查 `pdo_mysql`，然后打开浏览器 |
| **`start-sqlite.bat`** | 免数据库启动（SQLite 模式），先跑起来看看效果用 |

两个脚本都会自动设置 `PHPRC`，绕开「Windows 版 PHP 在中文路径下加载不了扩展」这个坑。

### 1. 准备数据库（MySQL 8.0）

**先确认 MySQL 服务在跑**：任务管理器 → 服务，找 `MySQL80`（或 `MySQL`）→ 状态应为「正在运行」。
没启动就右键启动；没装就去 [MySQL 官网](https://dev.mysql.com/downloads/installer/) 装一个 MySQL Installer（选 Server only 即可）。

装完后创建账号（用 root 登录 MySQL 后执行）：

```sql
CREATE USER IF NOT EXISTS 'wzq'@'localhost' IDENTIFIED BY 'wzq';
GRANT ALL PRIVILEGES ON *.* TO 'wzq'@'localhost' WITH GRANT OPTION;
FLUSH PRIVILEGES;
```

> 如果安装 MySQL 时已经建过 `wzq` 账号，这步可以跳过。
> 用 `127.0.0.1` 连接时账号主机名要写 `localhost`（MySQL 会把 127.0.0.1 视为 localhost）。

数据库连接信息写在 `config.php`（**当前已按 wzq / wzq 配好**）：

```php
'db' => [
    'driver' => 'mysql',      // 生产用 mysql
    'host'   => '127.0.0.1',
    'port'   => 3306,
    'name'   => 'gomoku',     // 库不存在会自动创建
    'user'   => 'wzq',
    'pass'   => 'wzq',
    'charset'=> 'utf8mb4',
],
```

> 也可以用环境变量覆盖，方便区分环境：
> `GMK_DB_HOST` / `GMK_DB_PORT` / `GMK_DB_NAME` / `GMK_DB_USER` / `GMK_DB_PASS` / `GMK_DB_DRIVER` / `GMK_DEBUG`

### 2. 跑安装向导

浏览器打开 `http://你的域名/install.php`，看到「安装完成」即可（可重复执行，不会清空数据）。
命令行也可以：`php install.php`。

**安装失败时不用猜** —— 页面会直接告诉你卡在哪一步（连接被拒 / 密码错 / 没加载 pdo_mysql），
下面还有一栏「环境体检」列出 PHP 版本、已加载的 PDO 驱动、连接目标等。

安装会创建 6 张表，并写入一个演示账号 **demo / demo123**。

> 排查问题用 **`check.php`**（只读诊断页）：会列出 PHP 版本、已加载的 PDO 驱动、
> 实际连到的库名、库里有几张表、缺哪几张。它不显示数据库密码。
> 全部跑通之后可以把它删掉，避免暴露库名和账号。

### 3. 部署

**Apache**：把整个目录丢进 `htdocs` 就行，`.htaccess` 已经处理好安全规则。

**Nginx + PHP-FPM**：
```nginx
server {
    listen 80;
    server_name gomoku.example.com;
    root /var/www/gomoku-online;
    index index.html;

    location ~ ^/(lib|sql|tests|assets/src|data)/ { deny all; }
    location ~ ^/(config\.php|package\.json|tailwind\.config\.js)$ { deny all; }

    location ~ \.php$ {
        include        fastcgi_params;
        fastcgi_pass   unix:/run/php/php8.2-fpm.sock;
        fastcgi_param  SCRIPT_FILENAME $document_root$fastcgi_script_name;
    }
}
```

**本地开发**：
```bash
php -S 127.0.0.1:8080 -t .
# 打开 http://127.0.0.1:8080/
```

> ⚠️ PHP 内置服务器是**单进程**的，长轮询会把站点堵住。
> 代码里已经做了自动降级：检测到 `cli-server` 时轮询时长压到 1 秒，功能不受影响。
> 想要真正的长轮询请用 Apache / Nginx + PHP-FPM。

### 4. 没有 MySQL？先用 SQLite 跑起来

改 `config.php` 的 `'driver' => 'sqlite'`（或设 `GMK_DB_DRIVER=sqlite`），
零依赖、单文件数据库，装完就能玩。功能与 MySQL 完全一致，方便本地调试。

---

## 前端构建（TailwindCSS）

界面是 **白色主题**：浅灰底 + 白色卡片 + 柔和阴影，强调色用靛蓝/紫罗兰/青。
设计令牌（配色、阴影、动画）在 `tailwind.config.js`，
组件类（`.panel` / `.btn` / `.pill` / `.input` / `.seg` / `.switch` …）在 `assets/src/input.css`。

`assets/tailwind.css` 是构建产物，已经生成好了，**部署时不需要 Node**。
只有改了 `index.html` / `assets/app.js` 里的 class 或者 `tailwind.config.js` 才需要重新构建：

```bash
npm install          # 只需一次
npm run build:css    # 一次性构建（压缩）
npm run watch:css    # 开发时监听改动
```

想换配色只要改 `tailwind.config.js` 里的 `colors`，或者 `input.css` 组件层里的几个色值，重跑一次构建即可。

图标用的是 **Font Awesome 6.5.2**，已完整本地化到 `assets/vendor/fontawesome/`，
**不依赖任何外网 CDN**，内网 / 离线环境也能正常显示。

---

## 测试

先启动服务（默认 8080），然后：

```bash
# 规则引擎单元测试（66 项：围棋提子/自杀/打劫/数子、象棋走法/将军/将死/困毙）
php tests/rules_test.php

# 表结构升级与缺列自愈（19 项：老表结构、版本戳说谎、INSERT 自愈）
php tests/migrate_test.php

# 五子棋接口端到端（78 项：账号、建房、落子、胜负、战绩、悔棋、长轮询、人机、匹配、权限）
python tests/e2e_test.py http://127.0.0.1:8080/api.php

# 多游戏接口（47 项：围棋提子/弃手终局/自杀拦截、象棋走法校验/记谱、按游戏隔离匹配）
python tests/multigame.py http://127.0.0.1:8080/api.php

# 房间生命周期（38 项：离开销毁、离开判负、闲置自动关闭、再来一局换房、排行榜）
#   第二个参数指向一个用 GMK_IDLE_LIMIT=3 启动的实例，用来快速验证「闲置自动关闭」
GMK_IDLE_LIMIT=3 php -S 127.0.0.1:8098 -t . &
python tests/room_lifecycle.py http://127.0.0.1:8080/api.php http://127.0.0.1:8098/api.php

# 浏览器真实渲染（40 项，Edge 无头 + CDP，产出截图到 tests/shots/）
node tests/browser_check.mjs http://127.0.0.1:8080/

# 多游戏浏览器渲染（18 项：游戏切换、围棋落子与 AI、象棋选子与走子、中文记谱）
node tests/browser_multigame.mjs http://127.0.0.1:8080/

# AI 引擎降级路径（9 项：Worker 握手 + 禁用 Worker 后三种棋仍能应手）
node tests/ai_fallback.mjs http://127.0.0.1:8080/

# 棋盘尺寸稳定性（5 种窗口 × devicePixelRatio 组合，反复操作断言尺寸不变）
node tests/board_stability.mjs http://127.0.0.1:8080/
```

---

## 关键设计说明

### 身份识别：不用 PHP session
长轮询会长时间挂起连接，而 PHP session 是**文件锁**——两个人同时在线就能把站点锁死。
所以这里完全不用 `session_start()`，改成数据库 `sessions` 表 + 双 Cookie：

- `gmk_tok`：登录令牌（64 位十六进制，HttpOnly + SameSite=Lax）
- `gmk_guest`：游客令牌（32 位十六进制）

### 实时同步：长轮询 + 乐观锁
客户端 `poll` 时带上自己已知的 `version` 和最后一条聊天 ID，服务端挂起等待，
直到房间 `version` 变化或有新聊天才返回（最长 20 秒），巡检间隔默认 **120ms**
（`config.php` 的 `poll_interval_ms`）—— 也就是「对手落子 → 我看到」的延迟下限约 0.1~0.2 秒。

**自己落子不等服务器**：点击后立刻本地落子并重绘，请求在后台发；
若被拒绝（位置被占、不是你的回合）再回滚并重新同步。手感是 0 延迟。

顶栏有个小圆点显示最近一次同步的往返耗时，绿 <300ms / 黄 <800ms / 红 >800ms，方便判断网络状况。

所有改棋局的操作都写成：
```sql
UPDATE rooms SET ... , version = version + 1 WHERE id = ? AND version = ?
```
`rowCount = 0` 就说明被别人抢先改了，接口返回最新状态让前端自动对齐。
这样并发落子、双端同时提交 AI 着法都不会写坏数据。

> 共享主机上如果 PHP 进程吃紧（长轮询会占住一个进程），把 `poll_interval_ms` 调到 200~300，
> 或者把 `poll_timeout` 调小让连接更快释放。

### AI 怎么跑
AI 引擎是纯前端 JS，跑在 Web Worker 里（不阻塞界面）。人机对战时：

1. 轮到 AI，客户端用 `seed = hash(房号 + 手数)` 播种随机数 → **走子结果确定**
2. 算好后调 `place` 提交，服务端只校验「是否轮到 AI」「位置是否合法」
3. 观战者也可以代打（仅当人类玩家掉线超过 40 秒时），
   因为走子确定，多方同时提交也是同一个点，乐观锁会保证只有一次生效

> Worker 不可用时会自动降级到主线程计算，功能不会丢。

### 胜率怎么算
每一手之后，客户端把局面丢给 Worker 调 `GomokuEngine.analyze()`，
它会先做战术判定（成五 / 双四 / VCF 连续冲四 / VCT 威胁空间搜索），
没有必胜必败手段时才走深度搜索，最后换算成黑方胜率。
所以「黑方有 VCF 必胜」这类标签是**可证明的**，不是拍脑袋估的。

---

## 常见问题

**Q：页面提示「数据库尚未初始化 / 还没有建表」**
先打开 **`check.php`**（自检页），它会直接告诉你：
连的是哪个库、库里有几张表、缺哪几张、连不上的话具体是什么错。
三种常见情况：
1. 表确实没建 → 访问 `install.php`
2. `config.php` 里的 `db.name` 和当初建表的库不是同一个 → 改成一致的再跑一次 `install.php`
3. 连不上 → 看下面的服务问题

**Q：页面提示「数据库连接失败：连不上 MySQL 服务器」**
MySQL 服务没启动。打开「服务」（services.msc）找到 `MySQL80` 启动它；
或者用命令行：`net start MySQL80`。装完 MySQL 默认是自启动的，如果一直没启动过可能是安装时取消了。

**Q：提示「数据库连接失败：MySQL 用户名或密码不正确」**
`config.php` 里的 `user` / `pass` 和 MySQL 里的账号对不上。
用 root 登录 MySQL 执行 `SELECT user,host FROM mysql.user;` 看看有哪些账号，
然后按上面的 SQL 建一个 `wzq@localhost`。

**Q：提示「PHP 没有加载 pdo_mysql 扩展」**
Windows 版 PHP 在**中文路径**下无法加载任何扩展。三种解法：
1. 把 PHP 目录挪到纯英文路径（推荐，一劳永逸）
2. 把需要的 DLL 复制到英文目录（如 `D:\lwphp-ext`），配一个独立 `php.ini`，用 `PHPRC=D:\lwphp-ext` 指过去
3. 直接双击 `start-sqlite.bat`，用 SQLite 模式跑（功能完全一样）

**Q：提示「数据库表结构过旧，缺少字段：rooms.game」**
线上是从旧版本升上来的，`rooms` 表缺新字段。正常情况下程序会**自动补列**，不用管。
如果自动补列失败（数据库账号没有 ALTER 权限），有三个办法：
1. 访问 `install.php` 重跑一次安装（它也会补列，并告诉你失败原因）
2. 访问 `check.php` 看「表结构」一栏，会列出缺哪些字段、以及补列失败的具体原因
3. 手动执行 `sql/upgrade.mysql.sql` 里的 ALTER 语句

**Q：升级后还是报「Unknown column」**
先确认 `lib/` 目录是**整体覆盖**过的 —— 尤其是 `lib/db.php`。
如果 `db.php` 是旧版，程序会提示「lib/db.php 过旧，缺少自动升级能力」。
另外可以删掉 `data/.schema` 文件，强制下次请求重新检查表结构。

**Q：想关掉游客模式**
`config.php` 里 `'guest_enabled' => false`，之后所有操作都要求登录。

---

## 开发时踩过的坑（留给以后）

**`SHOW TABLES LIKE ?` 在 MySQL 上会炸。**
MySQL 官方手册里明确写了 `SHOW TABLES` / `SHOW COLUMNS` **不属于支持预处理语句的语句**。
在 `PDO::ATTR_EMULATE_PREPARES = false`（原生预处理）下会直接抛：

```
SQLSTATE[42000]: Syntax error or access violation: 1064 ... near '?' at line 1
```

正确写法是查 `INFORMATION_SCHEMA`：

```sql
SELECT COUNT(*) FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
```

`lib/db.php` 里的 `tableExists()` 就是这么写的，并且还加了一层
`SELECT 1 FROM <table> LIMIT 1` 的兜底，防止 information_schema 读不到时误判。

**教训**：这个 bug 在 SQLite 驱动下永远测不出来（SQLite 的 `sqlite_master` 查询完全正常），
只有真连 MySQL 才会暴露。所以**换数据库驱动时，光看「功能一样」是不够的，得真跑一遍**。

**`lg:col-span-2` + `xl:col-start-3` 会凭空多出一列。**
`col-span-2` 是把 `grid-column` 的 **start 和 end 都**设成 `span 2`；
后面只写 `xl:col-start-3` 只覆盖了 start，end 仍然是 `span 2`
→ 右侧栏变成「从第 3 列起跨 2 列」，撑出一个隐式的第 4 列（宽度 0）。

平时看不出问题，但在 `devicePixelRatio ≠ 1` 时隐式列的 auto 宽度会随内容变化：
右边聊天/棋谱一更新，第 4 列就变宽一点，中间的棋盘列被挤窄一点 ——
表现出来就是**「每聊一次天、每落一次子，棋盘就小一圈，刷新才好」**。

修法：补上 `xl:col-span-1`，把 end 也明确成 span 1。
`tests/board_stability.mjs` 在 5 种窗口×DPR 组合下反复操作并断言棋盘尺寸不变，专门守这个坑。

**`height:100%` 的 canvas 会把固有尺寸反馈给父容器。**
canvas 的 `width`/`height` 属性（后备缓冲区尺寸，我们按 `size × devicePixelRatio` 设置）
会参与父容器的尺寸计算，而父容器又决定 canvas 的 CSS 尺寸 —— 形成循环。
修法：canvas 用 `position:absolute; inset:0` 彻底脱离布局流，
尺寸变化交给 `ResizeObserver` 驱动。

**滚动条出现/消失会改变视口宽度。**
内容高度在视口附近抖动时，滚动条反复出现会让棋盘忽大忽小。
`html { scrollbar-gutter: stable; }` 预留槽位即可根治。

**线上升级：表结构怎么自动补上。**
`rooms` 这类表加了字段后，老部署不会自动出现新列（`CREATE TABLE IF NOT EXISTS` 对已存在的表什么都不做）。
所以做了三层保障，任何一层生效就够：

1. `DB::maybeMigrate()` —— 比对 `information_schema.COLUMNS` 与实际定义，缺什么 `ALTER TABLE ADD COLUMN` 补什么；
   用 `data/.schema` 存版本号，版本没变就一次文件读直接返回。
2. **版本戳只在「该补的都补上了」时才写**。补列失败就不写，下次请求继续重试。
3. **`DB::run()` 缺列自愈** —— 万一版本戳状态不对（文件传了一半、手动改过），
   任何 SQL 报 `1054 Unknown column` / `no such column` / `has no column named` 时，
   会自动补列并**重试这条 SQL 一次**，业务代码完全无感。

顺带补了 `sql/upgrade.mysql.sql`（手动升级用）和 `check.php` 的「表结构」一栏
（列出缺哪些字段、以及补列失败的具体原因，通常是账号没有 ALTER 权限）。

**教训**：自动迁移不能只写「检查 + 执行」，
还得考虑**执行失败了怎么办** —— 失败后把版本戳写成「已完成」是最坑的，
会让系统永远卡在坏状态且不再重试。

**Web Worker 会被浏览器缓存，协议一变就静默失效。**
改过 `ai-worker.js` 的通信协议后，用户浏览器里可能还是旧 Worker：

- 新主线程发 `{game, state, side}`，旧 Worker 读 `d.board` → `undefined`
- 旧 Worker 内部 `Int8Array.from(undefined)` → 抛 `undefined is not iterable`
- 表现是「AI 一直思考不动、提示也用不了」，但**页面本身不报错**，非常难查

三层防护：

1. **握手**：Worker 加载后主动 `postMessage({type:'hello', v:4})`，
   主线程比对 `ENGINE_VERSION`；不一致或 3 秒没回应 → 永久走主线程，并打印可操作的提示
2. **URL 缓存击穿**：`new Worker('assets/ai-worker.js?v=' + ENGINE_VERSION)`，
   `index.html` 里所有 css/js 也带 `?v=4`。**改协议时记得把版本号一起 +1**
3. **降级路径必须和 Worker 同构**：主线程的 `inline()` 曾经还是五子棋专用实现
   （读 `payload.board`），多游戏改造后直接崩。现在它和 `ai-worker.js` 走同一套按游戏分发逻辑

`tests/ai_fallback.mjs` 用 `Page.addScriptToEvaluateOnNewDocument` 把 `window.Worker`
替换成会抛异常的构造函数，强制走降级路径，验证**三种棋的 AI 在主线程模式下都能正常应手**。


---

## 许可

本项目以 **GNU General Public License v3.0** 发布，完整条款见 [LICENSE](LICENSE)。

```
Copyright (C) 2026 1522463898

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, version 3 of the License.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.
```

简单说：可以自由使用、修改、分发，也可以商用；但**分发修改后的版本时必须同样以 GPL-3.0 开源，并附上完整源码**。

第三方组件（Font Awesome 的 CC BY 4.0 / SIL OFL 1.1 / MIT，Tailwind CSS 的 MIT）不适用本项目的 GPL，
各自条款与署名要求见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

五子棋 AI 引擎与棋盘逻辑源自作者早期的 `gomoku.html`，一并按上述条款授权。
