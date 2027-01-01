# dsh-cost-log

DSH 插件：在输入框旁显示当前对话的**费用、额度消耗与 Token 用量**。



<p align="center">
  <img src="./docs/assets/cost-badge-preview.jpg" alt="dsh-cost-log 输入框费用徽标演示" width="972">
</p>

## 功能

💰 显示当前对话累计费用

`≈` 表示只包含可计价的部分

## 计费范围

仅统计 DeepSeek 模型，按其调用路由计价：

* **DSH 内置官方模型**（`deepseek-official`、`deepseek-account`）：按 DeepSeek 官方价目与时段计费，遵循「费用货币」设置。
* **OpenCode Go**（`opencode-go`，订阅额度制）：按 OpenCode 官方 Go 价目折算为**月额度消耗百分比**；档位在 设置 → 通用 → OpenCode Go 套餐 选择（Go / Go Plus / Go Teams）。
* **OpenCode 按量**（`opencode`，含免费模型）：按 OpenCode 官方 USD 价目显示金额。

OpenCode 官方仅公布美元价，涉及 OpenCode 的会话统一以 USD 显示。OpenCode Go 的百分比是**当前会话**消耗占所选档位月额度的比例，不代表账户实际剩余额度。同一对话混用额度制与按量或官方直连模型时，优先按金额（USD）显示。

其他模型不计价，UI 以 `≈` 标记金额（或百分比）仅含可计价部分。

## 安装

```bash
dsh plugin --profile web add github:Misaka15424/dsh-cost
```

安装完成后，**重启 DSH Web**。

### 卸载

```bash
dsh plugin --profile web remove github:Misaka15424/dsh-cost
```

> ⚠️ npm 上存在一个同名旧包，已经停止维护。请使用上面的 GitHub 安装方式。

## 要求

* DSH `0.1.5+`

## License

MIT

## 致谢

本项目基于 [kami-mura/dsh-cost](https://github.com/kami-mura/dsh-cost) 修改而来。
