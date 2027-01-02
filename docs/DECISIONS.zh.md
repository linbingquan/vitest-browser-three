# 设计决策与平台发现（中文译本）

> 英文原版：[`DECISIONS.md`](./DECISIONS.md)。本文为完整中文翻译，英文版为权威版本。

> 集中记录开发过程中的重要决策与实测平台怪癖，避免重复调研。
> 本项目目前为未发布单人项目，采用轻量级单一文档而非完整 ADR；若未来贡
> 献者增多，可平滑升级为 ADR 目录。

## 上游对齐

参照上游：three.js 原型 GPU 测试工具（自
[three.js PR #35323](https://github.com/mrdoob/three.js/pull/35323)
起基于 Vitest），当前文件：

- [`gpu-test-utils.js`](https://github.com/mrdoob/three.js/blob/dev/test/unit/src/nodes/tsl/gpu-test-utils.js) — `gpuTest` / `gpuFuzzTest`
- [`gpu-raw-test-utils.js`](https://github.com/mrdoob/three.js/blob/dev/test/unit/src/nodes/tsl/gpu-raw-test-utils.js) — `rawComputeTest` / `readUintBuffer` / `readIntBuffer`

| 维度                  | 上游                                                                                        | 本库选择                                              | 理由                                                                                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| gpuFuzzTest 形态      | `(name, count, buildFn, options)` 位置参数                                                  | `(name, spec)` 对象                                   | 自文档化；CPU 参考值是本库核心目的                                                                                                                                                                      |
| fuzz 输入生成         | GPU 端基于 `instanceIndex`（buildFn 直接接收实例索引，由用户自行派生输入）                  | CPU 确定性函数 → storage 缓冲                         | 支持任意分布；与 CPU expected 函数模型匹配                                                                                                                                                              |
| 每实例多断言          | site 预算制（`maxSitesPerInstance`）                                                        | 单一 `test` 表达式                                    | 规避 WebGL2 transform-feedback 缓冲预算问题                                                                                                                                                             |
| message 参数          | 有                                                                                          | 有                                                    | 已实现并有测试与文档覆盖                                                                                                                                                                                |
| 后端配置              | 仅单次调用 `backends` 选项                                                                  | 仅单次调用 `backends` 选项                            | 与上游一致。套件级默认可用一行用户自写的 `gpuTest` 包装函数表达；我们不内置它，因为包装函数足够简单，且用户可能想自定义来源（如从 `process.env` 读取）                                                  |
| 渲染器生命周期        | 共享缓存，无自动清理                                                                        | 共享缓存 + 主入口自动清理（`afterAll`）               | 减少样板代码；pure 入口保留手动控制选项                                                                                                                                                                 |
| Canary 值生成         | 每次 test × backend 随机生成（`randomCanaryValue()`）                                       | 每次 test × backend 随机生成（`randomCanaryValue()`） | 已采用上游策略，防止 WebGL2 fallback 上的 stale-kernel 误报                                                                                                                                             |
| gpuFuzzTest 矩阵支持  | 通过 `maxColumnsPerSite` 可选支持（默认 1；3/4 用于 mat3/mat4）                             | 不支持                                                | 矩阵值输出不是 fuzz 的强用例——矩阵公式是多项式的，手工挑几个输入就能覆盖大样本会覆盖的范围。按行拆分成 `vec2`/`vec3` 的 fuzz 调用能表达同样的覆盖，同时失败信息更细粒度。仅在具体用户需求出现时重新评估 |
| rawComputeTest 上下文 | `{ assert, renderer }`（包含 Vitest `assert` 对象）                                         | `{ renderer }`（调用者自行使用 Vitest 断言）          | 框架无关；调用者完全控制断言风格                                                                                                                                                                        |
| 缓冲读回辅助函数      | raw utils 中仅 `readUintBuffer` / `readIntBuffer`；float 由断言模块的内部 `readBuffer` 处理 | raw utils 中 `readUintBuffer` / `readIntBuffer`       | 与上游一致 — 两个模块都只暴露 atomic/subgroup 测试所需的整数读回。Float 断言属于 `gpuTest` 的职责                                                                                                       |

**总体策略**：自主维护实现、吸收上游设计思想（canary 检测、裸
instanceIndex 寻址、AssertWriteNode 式类型解析），不依赖 three.js 内部
测试工具。持续监控 `test/unit/src/nodes/tsl/gpu-test-utils.js` 和
`test/unit/src/nodes/tsl/gpu-raw-test-utils.js` 的提交（已在
[three.js PR #35323](https://github.com/mrdoob/three.js/pull/35323) 中从
QUnit 迁移至 Vitest），待上游毕业成正式 API 后再评估切换或提供兼容层。
（实测：上游原型至今演化甚微；PR #35323 仅将 runner 适配到 Vitest，并新增
`disposeSharedRenderers()` 与 `test/gpu/setup.js` 清理逻辑，无公开 API 变化。）

## API 表面积最小化

- **原则**：仅当用户无法用一两行自己的代码实现某功能，且没有现成
  API 覆盖同一用例时，才添加公共 API。
- **在 0.0.x 期间的应用**（三个 API 在发布前引入并移除）：
  - `createGpuTest({ backends })` —— 基于闭包的套件级后端默认配置。
    被一行用户自写包装函数取代；该工厂相比 `gpuTest(name, fn, { backends })`
    没有增加任何能力，也不给用户自定义默认值（如从 `process.env`
    读取）的空间。
  - `readFloatBuffer` —— 针对 float 存储缓冲的公共回读辅助函数。
    Float 值通过 `gpuTest` / `gpuFuzzTest` 断言，由它们处理容差与
    诊断；暴露原始 float 回读会诱导用户绕过断言层。
  - `canaryCheck()` —— "此后端能否执行 compute kernel" 的公共探针。
    内部 canary 已在 `gpuTest` / `gpuFuzzTest` 中覆盖同一失败模式；
    独立探针只是重复机制，未增加面向用户的能力。
- **理由**：这三个 API 均在开发期间引入，在追问"用户能用几行实现吗？"
  后移除——三者的答案都是"能"。保留它们会扩大公共表面而不增加能力。
- **重新评估**：如果未来的用例确实无法用几行用户代码表达，届时再
  添加该 API，并给出针对该用例的具体理由。

## 本地命名约定

- `*Buffer` — `StorageInstancedBufferAttribute` 实例（CPU 侧描述符）
- `*Storage` / `*StorageNode` — TSL `storage()` 节点（GPU 侧 shader 变量）

基于角色的命名优于基于类型的命名；与上游
`gpu-test-utils.js` 中 `readUintBuffer(renderer, buffer)` 对同一类型使用
`buffer` 的约定一致。当作用域内只有一个 buffer 时，使用无前缀的 `buffer`
也是允许的。

## 平台发现

### WebGL2 transform-feedback 寻址约束

- **发现**：除裸 `instanceIndex` 节点外的任何写入目标（算术偏移、JS 常量
  索引）都会塌缩到 slot 0。
- **影响**：批量分发必须用 `If(instanceIndex.equal(row), ...)` 定址。当
  每次 pass 恰好只分发一个实例（如旧版单调用 gpuTest）时 instanceIndex
  恒为 0，必须用常量索引——两种模式不可混用，需按 dispatch 结构选择。

### three r0.184–r0.187 未显式传 count 时 WebGL2 compute 注册重复 varying

- **现象**：WebGL2 回退路径下，compute kernel 中若 `storage()` 节点未显式指定
  元素数量，着色器链接会失败：
  `Two transform feedback varyings specify the same output variable (nodeVarying0)`。
  在 `GLSLNodeBuilder.registerTransform` 插桩可见每个 storage 节点的 `generate()`
  执行了两次，同一个 `varyingName` 被 push 两次；最终 pipeline 的 `attributes`
  为空，在本库表现为
  `Cannot read properties of undefined (reading 'isStorageInstancedBufferAttribute')`。
- **上游验证**：不引入本库、只用 three 写最小脚本（`storage(buffer, "vec4")` +
  `Fn(...).compute()` + WebGL2）在 r0.187 可复现；显式传入元素数量
  `storage(buffer, "vec4", count)` 后同一 kernel 在 r0.184–r0.187 正常链接并执行。
- **修复**：库内所有 `storage()` 调用改为显式传入元素数量（`totalRows`）。
  r0.188 也在上游修复了节点构建。`v0.0.1`–`v0.0.6` 原本就显式传 count，在
  r0.184–r0.187 均通过；`v0.0.7` 在改为惰性创建 storage 时漏传 count，因此在
  WebGL2 下要求 r0.188+（尽管其声明为 `three >=0.184.0`，见
  `docs/guide/compatibility.md`）。
- **影响**：最低支持 peer 仍为 `three >=0.184.0`，CI 矩阵覆盖 `0.184.0`、
  `0.185.1`、`0.186.1`、`0.187.0`、`0.188.0`。用户在旧版 three 上自行调用
  `storage()` 时也应显式传入 count。

### three r0.185 未使用 storage 节点破坏缓冲注册

- **发现**：创建了但从未在 kernel 中使用的 storage 节点，会导致其他被使
  用属性的后端缓冲注册失败（`getArrayBufferAsync` 抛 `'size' of undefined`）。
- **影响**：gpuTest 的空断言守卫必须在读取 `expectedStorage` **之前**
  拦截——零断言时该缓冲从未被 kernel 写入。

### TSL `mat4(Matrix4)` 转置差异

- **发现**：TSL 的 `mat4(Matrix4)` 相对 `Matrix4.elements`（列主序）存在
  转置关系。
- **影响**：矩阵测试应通过变换行为验证（如变换后的向量），而非裸元素比较。

### TSL `compute` 分发参数语义

- **发现**：`node.compute(totalInvocations, [workgroupSize])` 的第一个参数
  是 **总调用次数/实例数**，不是 workgroup 数量。`instanceIndex` 范围从
  `0` 到 `totalInvocations - 1`。第二个可选参数将线程分组到 workgroup
  中；省略它或使用 `[1]` 表示每个 workgroup 单线程。
- **影响**：像 `rawComputeTest` 这样验证跨 workgroup 原子性的测试，应保持
  `totalInvocations` 等于预期调用次数，并使用 `[workgroupSize]` 控制分组。
- **上游参考**：three.js `GPUAtomicsStorage.tests.js` 全程使用
  `.compute(dispatchCount, [WORKGROUP_SIZE])`，断言期望值为
  `dispatchCount`（而非 `dispatchCount * WORKGROUP_SIZE`）。

### Canary 静默失败检测

- **发现**：shader 构建失败（如 NaN literal 进入生成的 WGSL）时，
  `computeAsync` 可能**不 reject**，只异步 console.error；所有缓冲读回
  零初始化，全部断言以 0-vs-0 静默假通过。
- **决策**：缓冲预留一行无条件写 canary，每次 test × backend 调用随机生成
  （`randomCanaryValue()`）。回读后使用严格相等（`===`）检查。WebGL2 存储
  缓冲实际只能读一次，canary 与数据比较共享同一次读取的数组。
- **上游注记**：上游发现并复现了固定常量 canary 在 WebGL2 fallback 上的
  stale-kernel 漏洞。本库已采用相同的随机 canary 策略（`randomCanaryValue()`）
  来修复该隐患。

### TSL `color()` 节点类型归一化

- **发现**：`color(hex)` 产生的节点解析类型是 `"color"` 而非 `"vec3"`，
  尽管它在 shader 中行为与 vec3 一致。
- **决策**：AssertionNode 在类型比较前将 `"color"` 归一化为 `"vec3"`，
  使 `closeRel(colorNode, [r, g, b])` 可直接使用。

### fp32/f64 在不连续点的分歧（fuzz 参考值）

- **发现**：fuzz 输入上传前被舍入为 f32，但 CPU 参考值由 f64 原值计算。
  在 `fract`/`step` 阈值附近两者可能落在不连续点两侧，即使双方都"正确"
  也会失败。
- **决策**：(1) `expected(x, i)` 接收 f32 舍入后的输入（`Math.fround`），
  与 GPU 实际接收一致；(2) CPU 参考比较 shader 字面量时使用 f32 舍入后的
  常数（`Math.fround(0.15)` 而非 `0.15`）；(3) 建议用户在靠近不连续点
  (`fract`, `step`) 时使用半步采样 `(i + 0.5) / n` 以避免输入精确落在不
  连续点上——这是文档中的用户建议，库本身不强制。

### 真实场景片段覆盖

计划中的片段（尚未实现）：

- 条纹着色（Fn/step/abs/mix/color）
- 动画扭曲条纹（uv/time/distance/fract/negate）
- If/Else 条件选色
- 风格化边缘光照（normalize/dot/max/pow/smoothstep/clamp，三 vec3 输入 Fn）

新片段的收录标准：必须覆盖尚未测试的编译模式；几何/渲染上下文节点
（positionLocal、uv、time）必须重构为显式参数。

## 插件与 fixture 扩展性

- 当前断言集（eq/closeAbs/closeRel/关系断言）是封闭的，对首次发布而言已
  足够。
- 自定义比较 kind 的插件系统未来可行且无需 GPU 侧改动：所有比较都在回读
  后的 CPU 侧完成，改造成本仅是将 `compareComponents`/`describeFailure`
  改为注册表（轻到中）。
- Vitest fixture 扩展（`test.extend()`）可行：将 `gpuTest` 包装为 harness
  工厂（返回 assert/run/dispose）；如 fixture 需要隔离实例，渲染器单例可
  改为可注入（中等成本）。
- 两者均不强制破坏现有 `gpuTest` 签名——无需发布前铺垫。

## 多后端策略

- 套件默认跑双后端：`['webgpu', 'webgl']`（后者是 `forceWebGL: true` 的
  `WebGPURenderer`）。
- 不可用后端软跳过（console.warn）；仅当所有请求的后端都不可用时才失败。
- 后端选择为单次调用方式；本库不提供套件级默认 API（用户可按需写一行包装函数）。
- 后端内失败在错误信息末尾追加 `[backend: xxx]` 标签（只追加不替换，避
  免破坏基于正则的断言匹配）。

## 渲染器缓存

- 渲染器按后端缓存；init 失败会被记住（failed 标记）使探测保持廉价。
- 缓存 promise 上附加非重抛的 `.catch` 标记失败并记录日志，同时保留原始
  rejection 给首个调用者——后续调用经 failed 标记同步抛错（无
  unhandledrejection 噪音）。

## 底层计算缓冲回读

- **决策**：整数回读辅助函数要求传入底层 storage attribute（`node.value`），
  而非 TSL 节点本身。这提供了编译时类型安全并保持辅助函数职责单一；与无
  类型约束的上游原型不同，我们不自动解包节点。调用者显式传入 `.value`。
- **决策**：当设置了 `requiredFeature` 且渲染器不支持该特性时（
  `renderer.hasFeature(...)` 返回 false），**或后端不提供特性检测能力**
  （`typeof renderer.hasFeature !== "function"`，例如 WebGL fallback），
  测试会带警告软跳过，而非失败。这使得 `subgroups` 和其他特性依赖测试
  在不同后端和 CI 环境中保持可移植。

## 测试分类

- 纯数学/表达式测试（`test/math.test.ts`）
- Fuzz 测试（`test/fuzz.test.ts`）
- 多后端与探测测试（`test/backend.test.ts`）
- Canary 机制（`test/canary.test.ts` — 内部 canary 回归测试）
- 底层计算与整数回读测试（`test/raw-compute.test.ts`）
- 容差语义单元测试（`test/tolerance.test.ts`）

### three 内部 API 的类型安全治理

- 未类型化 three API 的最小结构接口集中存放在 `src/three-internals.ts`
  （作为我们对 three 内部假设的唯一事实来源）。
- `AssertionNode.setup` 的 builder 类型为
  `NodeBuilderLike & Parameters<Node["getNodeType"]>[0]`，而非 deep import
  three 内部的 NodeBuilder 类——后者跨 minor 版本脆弱，且与外部化策略冲突。

## 依赖策略

- `three` 与 `vitest` / `@vitest/*` 一律 external，绝不内联。
  早期构建曾通过传递性入口自动内联 vitest 内部包；现已通过
  `neverBundle` 配置加以保护。
- `three >=0.184.0` 与 `vitest ^4.1.0 || ^5.0.0` 声明为 peerDependencies；
  本库运行时直接 import vitest，要求项目直接依赖它。CI 在 Vitest 4 与 5 上
  都运行浏览器测试套件（唯一运行时接触点是 `afterAll`）。不支持 Vitest 4.0.x：
  `vitest@4.0.0` 会拒绝 Vite 7.2 起使用的 `getBuiltins` module-runner 请求，
  为了它固定旧版 Vite 不划算。
- 已禁用 `pack.exports` 自动生成：tsdown 的实验性 exports 元数据会重写
  package.json 的 `exports` 映射且丢失 `"types"` 条件，导致 TypeScript 消
  费者在 node16/nodenext/bundler 解析下找不到类型声明。改为手工维护
  exports 映射；仅当未来 tsdown 能保留现有条件时再重新评估。

## 容差语义

- `closeRel` 使用标准相对公式
  `|a - e| <= tolerance * max(|a|, |e|, 1e-12)`。
  选择它而非早期 floor-1 公式（`tolerance * max(1, |e|)`）是因为后者对
  小于 1 的值行为不一致——floor-1 对小输入实际退化为绝对容差，出人意料
  且难以推理。标准公式也是多数测试库做相对比较的惯例。
- `closeAbs` 可用于显式绝对容差。
- CPU 常量可直接传给 `closeAbs` / `closeRel`；内部经 `cpuToNode()` 转换。
- `gpuFuzzTest` 默认使用相对容差（公式与 `closeRel` 相同）。
  `tolerance` 接受一个裸数值（相对）或 `{ kind: "absolute", value }`
  以切换为绝对容差（`|a - e| <= value`）。

  动机：相对容差在周期性函数的零交叉点附近会失效。例如，`sin(f32(π))`
  在 GPU 上返回接近 0 的值，而 `Math.sin(f32(π))` 在 CPU 上用 f64 返回
  `-8.74e-8`。相对容差在零点附近的允许误差是 `tolerance * 1e-12`（由
  `ZERO_FLOOR` 决定），远小于 f32/f64 的实际差异，导致误报。绝对容差
  通过将原始差值与容差值比较来避免这个问题。

  该公共 API 以 `tolerance` union（`number | { kind: "relative" | "absolute"; value: number }`）
  这一形式来体现这一设计选择，而非布尔开关（`absolute: boolean`）。裸数值是相对容差的缩写——
  相对容差是默认模式，也是几乎每个调用点都需要的，而裸数值的写法最短。布尔开关（`absolute: true`）会有
  (a) 一个反向的默认值（`true` 开启非默认模式），以及
  (b) 藏在标志里、含义不透明的语义；而该 union 的 `kind` 自文档化，
  并为添加 `ulps` 这类 `kind` 留有余地，且不破坏现有调用点。
