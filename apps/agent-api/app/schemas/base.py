from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class CamelModel(BaseModel):
    """所有对外 JSON 统一走 camelCase，与前端 TS 类型逐字段对齐。

    - Python 侧保持 snake_case 可读性
    - 对外序列化统一 `model_dump(by_alias=True)`，字段名即 TS 里的字段名
    """

    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
    )

    def to_wire(self) -> dict[str, Any]:
        """序列化成发给前端的 JSON 结构（camelCase，丢掉 None）。"""
        return self.model_dump(by_alias=True, exclude_none=True)
