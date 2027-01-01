# dsh-cost-log

A DSH plugin that displays the current conversation's **cost, quota usage, and token usage** next to the input box.

Historical messages are included in the calculation, and DeepSeek official pricing is applied by date and time.

Historical messages are included in the calculation.

<p align="center">
  <img src="./docs/assets/cost-badge-preview.jpg" alt="dsh-cost-log cost badge beside the message composer" width="972">
</p>

## Features

* 💰 Display the accumulated cost of the current conversation
* 🔢 Display token usage
* 📚 Include historical messages in the calculation
* 🕐 Automatically apply the appropriate DeepSeek pricing based on date and time
* 🖱️ Hover over the cost badge to see the model in use and its price
* 💱 Support CNY / USD display

  * Settings → General → Cost Currency
* 🧮 OpenCode pay-as-you-go amounts and OpenCode Go quota percentages
* `≈` means the amount or percentage covers only the priced part

## Pricing Scope

Only DeepSeek models are priced, by the route that served them:

* **DSH built-in official routes** (`deepseek-official`, `deepseek-account`): DeepSeek official prices with peak/off-peak periods; follows the Cost Currency setting.
* **OpenCode Go** (`opencode-go`, subscription quota): converted from OpenCode's official Go prices into a **monthly-allowance percentage**; choose Go / Go Plus / Go Teams in Settings → General → OpenCode Go Plan.
* **OpenCode pay-as-you-go** (`opencode`, including free models): shown as an amount using OpenCode's official USD prices.

OpenCode publishes USD prices only, so conversations that involve OpenCode are shown in USD. The OpenCode Go percentage is this conversation's share of the selected plan's monthly allowance, not the account's remaining balance. When a conversation mixes quota-based models with pay-as-you-go or official-route models, the amount (USD) is shown instead.

Other models are not priced, and the UI marks the amount (or percentage) with `≈` to show it covers only the priced part.


## Installation

```bash
dsh plugin --profile web add github:Misaka15424/dsh-cost
```

Restart **DSH Web** after installation.

### Uninstall

```bash
dsh plugin --profile web remove github:Misaka15424/dsh-cost
```

> ⚠️ An old, discontinued npm package with the same name exists. **Do not install it.** Use the GitHub installation command above.

## Requirements

* DSH `0.1.5+`

## License

MIT

## Credits

Based on [kami-mura/dsh-cost](https://github.com/kami-mura/dsh-cost).
