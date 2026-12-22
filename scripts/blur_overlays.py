#!/usr/bin/env python3
"""Keep source subjects crisp while softening small edge text and corner logos."""
import argparse
import os
import subprocess
import sys

import cv2
import numpy as np
import pytesseract
from pytesseract import Output


def _ocr_boxes(frame):
    height, width = frame.shape[:2]
    scale = min(1.0, 1600.0 / max(width, height))
    sample = cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else frame
    data = pytesseract.image_to_data(
        cv2.cvtColor(sample, cv2.COLOR_BGR2GRAY),
        lang="eng+hin",
        config="--psm 11",
        output_type=Output.DICT,
        timeout=8,
    )
    boxes = []
    for index, value in enumerate(data.get("text", [])):
        try:
            confidence = float(data["conf"][index])
        except (KeyError, TypeError, ValueError):
            continue
        if confidence < 38 or len(str(value).strip()) < 2:
            continue
        x = int(data["left"][index] / scale)
        y = int(data["top"][index] / scale)
        w = max(1, int(data["width"][index] / scale))
        h = max(1, int(data["height"][index] / scale))
        if h > height * 0.15:
            continue
        # Keep the main subject area untouched; only clean small edge overlays.
        edge_text = x <= width * 0.18 or x + w >= width * 0.82 or y <= height * 0.18 or y + h >= height * 0.82
        if edge_text:
            boxes.append((x, y, w, h))
    return boxes


def _corner_boxes(width, height):
    zone_w = max(24, int(width * 0.14))
    zone_h = max(20, int(height * 0.10))
    return [
        (0, 0, zone_w, zone_h),
        (width - zone_w, 0, zone_w, zone_h),
        (0, height - zone_h, zone_w, zone_h),
        (width - zone_w, height - zone_h, zone_w, zone_h),
    ]


def _blur_regions(frame, boxes, pad=6):
    height, width = frame.shape[:2]
    mask = np.zeros((height, width), dtype=np.uint8)
    for x, y, w, h in boxes:
        left = max(0, x - pad)
        top = max(0, y - pad)
        right = min(width, x + w + pad)
        bottom = min(height, y + h + pad)
        if right > left and bottom > top:
            cv2.rectangle(mask, (left, top), (right, bottom), 255, -1)
    blurred = cv2.GaussianBlur(frame, (11, 11), 0)
    soft_mask = cv2.GaussianBlur(mask, (0, 0), 5).astype(np.float32) / 255.0
    soft_mask = soft_mask[:, :, None]
    return (frame.astype(np.float32) * (1 - soft_mask) + blurred.astype(np.float32) * soft_mask).clip(0, 255).astype(np.uint8)


def clean_frame(frame, ocr=True):
    detected = []
    if ocr:
        detected = _ocr_boxes(frame)
    cleaned = _blur_regions(frame, _corner_boxes(frame.shape[1], frame.shape[0]) + detected)
    return cleaned, len(detected)


def inspect_image(source):
    frame = cv2.imread(source, cv2.IMREAD_COLOR)
    if frame is None:
        raise RuntimeError("OpenCV could not decode the candidate image")
    height, width = frame.shape[:2]
    sample = frame
    scale = min(1.0, 1400.0 / max(width, height))
    if scale < 1:
        sample = cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    data = pytesseract.image_to_data(
        cv2.cvtColor(sample, cv2.COLOR_BGR2GRAY),
        lang="eng+hin",
        config="--psm 11",
        output_type=Output.DICT,
        timeout=8,
    )
    mask = np.zeros(sample.shape[:2], dtype=np.uint8)
    box_count = 0
    char_count = 0
    for index, raw_text in enumerate(data.get("text", [])):
        text = str(raw_text).strip()
        try:
            confidence = float(data["conf"][index])
        except (KeyError, TypeError, ValueError):
            continue
        if confidence < 40 or len(text) < 2:
            continue
        x = max(0, int(data["left"][index]))
        y = max(0, int(data["top"][index]))
        w = max(1, int(data["width"][index]))
        h = max(1, int(data["height"][index]))
        cv2.rectangle(mask, (x, y), (min(mask.shape[1], x + w), min(mask.shape[0], y + h)), 255, -1)
        box_count += 1
        char_count += len(text)
    coverage = float(np.count_nonzero(mask)) / float(mask.shape[0] * mask.shape[1])
    text_heavy = coverage >= 0.18 or (coverage >= 0.12 and (box_count >= 4 or char_count >= 24))
    decision = "reject" if text_heavy else "accept"
    print(f"TEXT_HEAVY_CHECK: boxes={box_count}, coverage_pct={coverage * 100:.1f}, chars={char_count}, decision={decision}")
    return 2 if text_heavy else 0


def clean_image(source, destination):
    frame = cv2.imread(source, cv2.IMREAD_COLOR)
    if frame is None:
        raise RuntimeError("OpenCV could not decode the source image")
    try:
        cleaned, detected = clean_frame(frame, True)
    except Exception as exc:
        cleaned, detected = clean_frame(frame, False)
        print(f"[Media cleaner] WARNING: OCR failed ({exc}); applied corner-badge fallback only.")
    if not cv2.imwrite(destination, cleaned, [cv2.IMWRITE_JPEG_QUALITY, 96]):
        raise RuntimeError("OpenCV could not write the cleaned image")
    print(f"[Media cleaner] Image: tight OCR boxes={detected}; corner badges=4; center subject preserved.")
    print(f"BLUR_APPLIED: detected_boxes={detected}, fallback_zones=ON(corners-only), output_path={destination}")
    return 0


def clean_video(source, destination):
    capture = cv2.VideoCapture(source)
    if not capture.isOpened():
        raise RuntimeError("OpenCV could not open the source video")
    fps = capture.get(cv2.CAP_PROP_FPS) or 25.0
    width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
    if width < 2 or height < 2:
        capture.release()
        raise RuntimeError("Source video has invalid dimensions")
    sample_every = max(1, int(fps))
    frame_no = 0
    detected_total = 0
    temp_video = destination + ".silent.mp4"
    writer = cv2.VideoWriter(temp_video, cv2.VideoWriter_fourcc(*"mp4v"), fps, (width, height))
    if not writer.isOpened():
        capture.release()
        raise RuntimeError("OpenCV could not create the temporary video")
    latest_boxes = []
    try:
        while True:
            ok, frame = capture.read()
            if not ok:
                break
            if frame_no % sample_every == 0:
                try:
                    latest_boxes = _ocr_boxes(frame)
                    detected_total += len(latest_boxes)
                except Exception as exc:
                    latest_boxes = []
                    print(f"[Media cleaner] WARNING: OCR failed near frame {frame_no} ({exc}); corner badges remain active.")
            writer.write(_blur_regions(frame, _corner_boxes(width, height) + latest_boxes))
            frame_no += 1
    finally:
        capture.release()
        writer.release()
    if frame_no == 0:
        raise RuntimeError("Source video contained no readable frames")
    try:
        result = subprocess.run(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", source,
             "-i", temp_video, "-map", "1:v:0", "-map", "0:a?", "-c:v", "libx264",
             "-preset", "veryfast", "-crf", "22", "-c:a", "aac", "-shortest", destination],
            check=False, capture_output=True, text=True, timeout=300,
        )
        if result.returncode != 0:
            raise RuntimeError(result.stderr[-800:])
    finally:
        try:
            os.remove(temp_video)
        except OSError:
            pass
    print(f"[Media cleaner] Video: frames={frame_no}; sampled OCR boxes={detected_total}; corner badges only.")
    print(f"BLUR_APPLIED: detected_boxes={detected_total}, fallback_zones=ON(corners-only), output_path={destination}")
    return 0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("kind", choices=("image", "video", "inspect"))
    parser.add_argument("--input", required=True)
    parser.add_argument("--output")
    args = parser.parse_args()
    if args.kind != "inspect" and not args.output:
        parser.error("--output is required for image and video cleaning")
    try:
        return inspect_image(args.input) if args.kind == "inspect" else (clean_image(args.input, args.output) if args.kind == "image" else clean_video(args.input, args.output))
    except Exception as exc:
        print(f"[Media cleaner] ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
