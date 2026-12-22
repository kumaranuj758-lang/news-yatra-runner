#!/usr/bin/env python3
"""Blur likely source overlays before News Yatra adds its own Reel graphics.

Uses Tesseract OCR boxes plus small, feathered corner zones for graphic logos.
For video, OCR is sampled once per second while corner zones are blurred on
every frame. Video audio is muxed back from the original with FFmpeg.
"""
import argparse
import os
import subprocess
import sys
import tempfile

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
    for i, text in enumerate(data.get("text", [])):
        text = str(text).strip()
        try:
            confidence = float(data["conf"][i])
        except (KeyError, TypeError, ValueError):
            continue
        if confidence < 38 or len(text) < 2:
            continue
        x = int(data["left"][i] / scale)
        y = int(data["top"][i] / scale)
        w = max(1, int(data["width"][i] / scale))
        h = max(1, int(data["height"][i] / scale))
        boxes.append((x, y, w, h))
    return boxes


def _corner_boxes(width, height):
    # Small fixed zones catch image logos and stylized marks that OCR misses.
    zone_w = max(24, int(width * 0.12))
    zone_h = max(20, int(height * 0.10))
    ticker_h = max(32, int(height * 0.16))
    return [
        (0, 0, zone_w, zone_h),
        (width - zone_w, 0, zone_w, zone_h),
        (0, height - zone_h, zone_w, zone_h),
        (width - zone_w, height - zone_h, zone_w, zone_h),
        (0, height - ticker_h, width, ticker_h),
    ]


def _blur_regions(frame, boxes):
    height, width = frame.shape[:2]
    pad = max(12, int(min(width, height) * 0.012))
    mask = np.zeros((height, width), dtype=np.uint8)
    regions = []
    for x, y, w, h in boxes:
        left = max(0, x - pad)
        top = max(0, y - pad)
        right = min(width, x + w + pad)
        bottom = min(height, y + h + pad)
        if right > left and bottom > top:
            cv2.rectangle(mask, (left, top), (right, bottom), 255, -1)
            regions.append((left, top, right - left, bottom - top))
    if not regions:
        return frame, 0
    radius = max(13, (min(width, height) // 32) | 1)
    blurred = cv2.GaussianBlur(frame, (radius, radius), 0)
    feather = max(3, int(min(width, height) * 0.008))
    soft_mask = cv2.GaussianBlur(mask, (0, 0), feather).astype(np.float32) / 255.0
    soft_mask = soft_mask[:, :, None]
    result = (frame.astype(np.float32) * (1 - soft_mask) + blurred.astype(np.float32) * soft_mask).clip(0, 255).astype(np.uint8)
    return result, len(regions)


def clean_frame(frame, ocr=True):
    boxes = _corner_boxes(frame.shape[1], frame.shape[0])
    detected = []
    if ocr:
        detected = _ocr_boxes(frame)
        boxes.extend(detected)
        lower_text = [b for b in detected if b[1] + b[3] >= frame.shape[0] * 0.72]
        if len(lower_text) >= 3:
            boxes.append((0, int(frame.shape[0] * 0.80), frame.shape[1], int(frame.shape[0] * 0.20)))
    cleaned, count = _blur_regions(frame, boxes)
    return cleaned, len(detected), count - 5


def clean_image(source, destination):
    frame = cv2.imread(source, cv2.IMREAD_COLOR)
    if frame is None:
        raise RuntimeError("OpenCV could not decode the source image")
    try:
        cleaned, detected, extras = clean_frame(frame, True)
        print(f"[Media cleaner] Image: OCR boxes={detected}; corner zones=4; extra blurred regions={extras}.")
    except Exception as exc:
        cleaned, detected, extras = clean_frame(frame, False)
        print(f"[Media cleaner] WARNING: OCR failed for image ({exc}); applied feathered corner and ticker fallback.")
    if not cv2.imwrite(destination, cleaned, [cv2.IMWRITE_JPEG_QUALITY, 94]):
        raise RuntimeError("OpenCV could not write the cleaned image")
    print(f"BLUR_APPLIED: detected_boxes={detected}, fallback_zones=ON, output_path={destination}")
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
                    print(f"[Media cleaner] WARNING: OCR failed near video frame {frame_no} ({exc}); corner fallback remains active.")
            boxes = _corner_boxes(width, height) + latest_boxes
            lower_text = [b for b in latest_boxes if b[1] + b[3] >= height * 0.72]
            if len(lower_text) >= 3:
                boxes.append((0, int(height * 0.80), width, int(height * 0.20)))
            cleaned, _ = _blur_regions(frame, boxes)
            writer.write(cleaned)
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
    print(f"[Media cleaner] Video: frames={frame_no}; sampled OCR boxes={detected_total}; feathered corner and ticker zones applied on every frame.")
    print(f"BLUR_APPLIED: detected_boxes={detected_total}, fallback_zones=ON, output_path={destination}")
    return 0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("kind", choices=("image", "video"))
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    try:
        return clean_image(args.input, args.output) if args.kind == "image" else clean_video(args.input, args.output)
    except Exception as exc:
        print(f"[Media cleaner] ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
