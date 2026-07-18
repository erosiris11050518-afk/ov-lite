#!/usr/bin/env python3
"""Resize and palette-compress the butterfly PNG used by ONE VOICE LITE."""

from __future__ import annotations

import argparse
import os
from pathlib import Path

from PIL import Image, ImageOps


PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_IMAGE = PROJECT_ROOT / "public" / "butterfly-guide.png"


def human_size(byte_count: int) -> str:
    value = float(byte_count)
    for unit in ("B", "KB", "MB"):
        if value < 1024 or unit == "MB":
            return f"{value:.1f} {unit}"
        value /= 1024
    return f"{byte_count} B"


def optimize_png(
    source: Path,
    output: Path,
    max_width: int,
    max_height: int,
    colors: int,
    force: bool,
) -> None:
    if not source.is_file():
        raise FileNotFoundError(f"找不到图片：{source}")

    original_bytes = source.stat().st_size
    with Image.open(source) as opened:
        image = ImageOps.exif_transpose(opened)
        original_size = image.size

        already_small = image.width <= max_width and image.height <= max_height
        already_indexed = image.mode == "P"
        if source.resolve() == output.resolve() and already_small and already_indexed and not force:
            print(
                f"已经优化，无需重复处理：{image.width}×{image.height}，"
                f"{human_size(original_bytes)}"
            )
            return

        image.thumbnail((max_width, max_height), Image.Resampling.LANCZOS)
        rgba = image.convert("RGBA")
        optimized = rgba.quantize(
            colors=colors,
            method=Image.Quantize.FASTOCTREE,
            dither=Image.Dither.FLOYDSTEINBERG,
        )

        output.parent.mkdir(parents=True, exist_ok=True)
        temporary = output.with_name(f".{output.stem}.tmp.png")
        try:
            optimized.save(temporary, format="PNG", optimize=True, compress_level=9)
            os.replace(temporary, output)
        finally:
            temporary.unlink(missing_ok=True)

    final_bytes = output.stat().st_size
    reduction = (1 - final_bytes / original_bytes) * 100 if original_bytes else 0
    print(
        f"优化完成：{original_size[0]}×{original_size[1]} → "
        f"{optimized.width}×{optimized.height}"
    )
    print(
        f"文件大小：{human_size(original_bytes)} → {human_size(final_bytes)} "
        f"（减少 {reduction:.1f}%）"
    )
    print(f"输出：{output}")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="缩小并压缩小蝴蝶 PNG")
    parser.add_argument("source", nargs="?", type=Path, default=DEFAULT_IMAGE)
    parser.add_argument("--output", type=Path, help="输出路径；默认覆盖输入文件")
    parser.add_argument("--max-width", type=int, default=384)
    parser.add_argument("--max-height", type=int, default=256)
    parser.add_argument("--colors", type=int, choices=range(2, 257), default=128)
    parser.add_argument("--force", action="store_true", help="即使已经优化也重新处理")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    if args.max_width < 1 or args.max_height < 1:
        raise ValueError("最大宽高必须大于 0")
    optimize_png(
        source=args.source.expanduser().resolve(),
        output=(args.output or args.source).expanduser().resolve(),
        max_width=args.max_width,
        max_height=args.max_height,
        colors=args.colors,
        force=args.force,
    )


if __name__ == "__main__":
    main()
