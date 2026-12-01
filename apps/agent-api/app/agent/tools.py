"""Tool definitions (OpenAI function-calling schema) and simulated execution."""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    parameters: dict[str, Any]
    #: Destructive tools pause the run for human approval before executing.
    requires_confirmation: bool = False


TOOLS: dict[str, ToolSpec] = {
    spec.name: spec
    for spec in (
        ToolSpec(
            name="query_revenue",
            description="Query revenue time series for a given metric and period.",
            parameters={
                "type": "object",
                "properties": {
                    "metric": {"type": "string", "description": "e.g. revenue, gross_margin"},
                    "period": {"type": "string", "description": "e.g. last 6 quarters"},
                },
                "required": ["metric", "period"],
            },
        ),
        ToolSpec(
            name="search_docs",
            description="Search the internal documentation index.",
            parameters={
                "type": "object",
                "properties": {"query": {"type": "string"}},
                "required": ["query"],
            },
        ),
        ToolSpec(
            name="delete_production_cache",
            description="Flush a production cache key. Irreversible; requires explicit approval.",
            parameters={
                "type": "object",
                "properties": {"cache_key": {"type": "string"}},
                "required": ["cache_key"],
            },
            requires_confirmation=True,
        ),
    )
}


def tool_definitions() -> list[dict[str, Any]]:
    """OpenAI-compatible ``tools`` array."""
    return [
        {
            "type": "function",
            "function": {
                "name": spec.name,
                "description": spec.description,
                "parameters": spec.parameters,
            },
        }
        for spec in TOOLS.values()
    ]


def requires_confirmation(tool_name: str) -> bool:
    return TOOLS.get(tool_name, ToolSpec(tool_name, "", {})).requires_confirmation


def parse_args(raw: str | None) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


async def execute_tool(name: str, args: dict[str, Any]) -> tuple[Any, bool]:
    """Simulated execution. Returns ``(result, is_error)``."""
    await asyncio.sleep(0.05)
    if name == "query_revenue":
        return {
            "metric": args.get("metric", "revenue"),
            "period": args.get("period", "last 6 quarters"),
            "points": [
                {"quarter": "2025Q2", "revenue": 118.4, "gross_margin": 31.5},
                {"quarter": "2025Q3", "revenue": 124.9, "gross_margin": 32.1},
                {"quarter": "2025Q4", "revenue": 131.2, "gross_margin": 33.8},
                {"quarter": "2026Q1", "revenue": 142.7, "gross_margin": 35.2},
                {"quarter": "2026Q2", "revenue": 151.3, "gross_margin": 36.9},
                {"quarter": "2026Q3", "revenue": 160.8, "gross_margin": 38.4},
            ],
        }, False
    if name == "search_docs":
        return {"hits": [{"title": f"Doc about {args.get('query', '')}", "score": 0.91}]}, False
    if name == "delete_production_cache":
        return {"cache_key": args.get("cache_key"), "flushed_keys": 1284, "status": "ok"}, False
    return {"error": f"Unknown tool {name!r}"}, True
