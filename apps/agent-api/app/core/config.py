"""运行期配置（全部可用环境变量覆盖）。"""

from __future__ import annotations

import os


def _csv(raw: str) -> list[str]:
    return [item.strip() for item in raw.split(",") if item.strip()]


class Settings:
    app_name: str = "Agent Stream Kit API"
    version: str = "0.1.0"

    # 浏览器直连后端时需要；走 Next 代理时同源，CORS 实际不参与
    allowed_origins: list[str] = _csv(
        os.getenv(
            "AGENT_ALLOWED_ORIGINS",
            "http://localhost:3000,http://127.0.0.1:3000",
        )
    )

    # 模拟流的人为延迟（秒），方便肉眼观察状态机流转
    mock_delay_scale: float = float(os.getenv("AGENT_MOCK_DELAY_SCALE", "1.0"))
    # 断点续传时重放缓存的倍速（0 表示不等待）
    replay_delay_scale: float = float(os.getenv("AGENT_REPLAY_DELAY_SCALE", "0.05"))
    # 内存 ledger 最多保留多少条 message 的完整脚本
    ledger_capacity: int = int(os.getenv("AGENT_LEDGER_CAPACITY", "50"))


settings = Settings()
