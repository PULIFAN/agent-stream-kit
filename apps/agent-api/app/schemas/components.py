"""Gen-UI 组件契约。

这里定义的是「后端能吐出哪些 UI 组件、每个组件的 props 长什么样」。
`component_name` 用 Literal 收成封闭枚举，payload 用 `component_name` 做判别键，
Pydantic 会在序列化前完成校验 —— 前端拿到的东西一定是渲染器认识的形状。
"""

from __future__ import annotations

from typing import Annotated, Any, Literal, Union

from pydantic import Field, model_validator

from .base import CamelModel


class ChartSeries(CamelModel):
    name: str
    data: list[float]
    color: str | None = None


class ChartCardProps(CamelModel):
    title: str
    subtitle: str | None = None
    chart_type: Literal["line", "bar", "area"] = "line"
    categories: list[str]
    series: list[ChartSeries]
    unit: str | None = None
    insight: str | None = None

    @model_validator(mode="after")
    def _check_series_shape(self) -> "ChartCardProps":
        if not self.categories:
            raise ValueError("categories 不能为空")
        if not self.series:
            raise ValueError("series 至少要有一条")
        for s in self.series:
            if len(s.data) != len(self.categories):
                raise ValueError(
                    f"series {s.name!r} 的 data 长度({len(s.data)}) "
                    f"必须与 categories 长度({len(self.categories)}) 一致"
                )
        return self


class ActionItem(CamelModel):
    label: str
    value: str


class ActionConfirmCardProps(CamelModel):
    title: str
    description: str
    action_id: str
    args: dict[str, Any] = Field(default_factory=dict)
    details: list[ActionItem] = Field(default_factory=list)
    confirm_label: str = "确认执行"
    cancel_label: str = "先不执行"
    destructive: bool = False


# ---------------------------------------------------------------------------
# ui_component 的 payload：以 component_name 为判别键的封闭联合
# 扁平结构（blockId / componentName / props），与前端 ContentBlock.gen_ui 一一对应
# ---------------------------------------------------------------------------


class ChartCardPayload(CamelModel):
    block_id: str
    component_name: Literal["ChartCard"]
    props: ChartCardProps


class ActionConfirmCardPayload(CamelModel):
    block_id: str
    component_name: Literal["ActionConfirmCard"]
    props: ActionConfirmCardProps


UIComponentPayload = Annotated[
    Union[ChartCardPayload, ActionConfirmCardPayload],
    Field(discriminator="component_name"),
]

ComponentName = Literal["ChartCard", "ActionConfirmCard"]
