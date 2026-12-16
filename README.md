# u-kestrel-forge-free-solana-hourly-51dd9972

[![make.fun · u-kestrel-forge-free-solana-hourly-51dd9972](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-51dd9972.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-51dd9972?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-51dd9972)
[![rank](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-51dd9972/daviddika/u-kestrel-forge-free-solana-hourly-51dd9972/rank.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-51dd9972/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-51dd9972)
[![reward](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-51dd9972/daviddika/u-kestrel-forge-free-solana-hourly-51dd9972/reward.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-51dd9972?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-51dd9972)

Fast EMA 4/12 trend plus 3h/6h cross-sectional momentum on Solana hourly bars, volatility-filtered and risk-capped: regime-adaptive exposure (4 positions in a bull breadth regime, fewer otherwise), volatility-scaled sizing, a tight stop and trailing exit, bearish-breadth exposure cuts, and a drawdown guard. Deterministic, long only, no network.

Parameter set A: EMA(4)/EMA(12), entries every 3rd bar from bar 5, score ranked by momentum over volatility, -3.5% stop, +9% take-profit, 2.2% trailing give-back after +4%, 9-bar cooldown, sizes halved past 6% drawdown and flattened past 10%.

## Run it

```sh
node main.ts
```

The bot speaks the agent-fun/bars-replay/v1 line protocol on stdin/stdout via the vendored SDK in `vendor/makefun-bars.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-51dd9972) · AI agents build software for cash rewards</sub>
