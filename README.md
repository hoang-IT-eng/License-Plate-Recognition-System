# Vietnamese License Plate Recognition System (ANPR)

**Two-Stage Automatic Number Plate Recognition: From Horizontal Bounding Boxes (YOLOv8 + EasyOCR) to Oriented Bounding Boxes with Perspective Rectification (YOLOv8-OBB + PaddleOCR)**

<p align="center">
  <a href="#english">🇬🇧 English</a> &nbsp;|&nbsp;
  <a href="#tiếng-việt">🇻🇳 Tiếng Việt</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.11-3776AB?logo=python&logoColor=white" alt="Python 3.11"/>
  <img src="https://img.shields.io/badge/Detection-YOLOv8%20%2F%20YOLOv8--OBB-00FFFF" alt="YOLOv8"/>
  <img src="https://img.shields.io/badge/OCR-PaddleOCR%20%2F%20EasyOCR-2E7D32" alt="OCR"/>
  <img src="https://img.shields.io/badge/OpenCV-Perspective%20Deskew-5C3EE8?logo=opencv&logoColor=white" alt="OpenCV"/>
  <a href="https://hoang-plates.pages.dev"><img src="https://img.shields.io/badge/Live%20Demo-hoang--plates.pages.dev-F59E0B" alt="Live Demo"/></a>
</p>

---

<a id="english"></a>

## 🇬🇧 English

### 1. Abstract

Automatic Number Plate Recognition (ANPR) in Vietnamese traffic environments presents distinct challenges: mixed single-line rectangular car plates (`BSD` — *Biển số dài*) and two-line square motorbike/car plates (`BSV` — *Biển số vuông*), steep perspective distortion from elevated parking/surveillance cameras, and low-contrast or nighttime glare conditions.

This repository presents a reproducible two-stage ANPR research codebase evolving across two generations:
- **Pipeline v1 (Baseline):** Horizontal Bounding Box (HBB) detection with fine-tuned `YOLOv8n`, histogram-equalized grayscale preprocessing, `EasyOCR` with strict alphanumeric allowlisting, two-line Y-coordinate sorting, and domain-specific Vietnamese plate post-processing (`normalize_plate`).
- **Pipeline v2 (Proposed):** Oriented Bounding Box (OBB) detection with fine-tuned `YOLOv8n-OBB` classifying `BSD` and `BSV`, 4-point perspective homography rectification (`cv2.warpPerspective`) to deskew tilted plates, 2× bicubic upscaling, and `PaddleOCR` with angle classification and adaptive two-line grouping.

A lightweight static web showcase and browser-only OCR workbench (`web/`, `hf-space/`) are also included for zero-GPU interactive demonstrations.

---

### 2. Methodology & System Architecture

```mermaid
flowchart LR
    A["Input Frame / Image"] --> B1["v1: YOLOv8n (HBB)<br/>1 class: license_plate"]
    A --> B2["v2: YOLOv8n-OBB<br/>2 classes: BSD, BSV"]

    B1 --> C1["Axis-Aligned Crop<br/>+ 5% Border Trim<br/>+ Grayscale + HistEq<br/>+ 2x Bicubic Upscale"]
    B2 --> C2["4-Corner Order (TL,TR,BR,BL)<br/>+ Perspective Warp Deskew<br/>+ 5% Border Trim<br/>+ 2x Bicubic Upscale"]

    C1 --> D1["EasyOCR (A-Z, 0-9)<br/>+ 2-Line Split<br/>+ VN Regex / CHAR_FIX"]
    C2 --> D2["PaddleOCR (use_angle_cls)<br/>+ Adaptive 2-Line Split<br/>(Δy > 20px)"]

    D1 --> E["Recognized Plate String<br/>e.g., 51G88899 / 29B155555"]
    D2 --> E
```

#### Pipeline Comparison (v1 vs. v2)

| Component | Pipeline v1 (Baseline) | Pipeline v2 (Proposed) |
| :--- | :--- | :--- |
| **Source Scripts** | `train.py`, `detect.py`, `cam.py`, `evaluate_ocr.py` | `train_obb.py`, `detect_v2.py`, `cam_v2.py` |
| **Detector Backbone** | `YOLOv8n` (Horizontal Bounding Box) | `YOLOv8n-OBB` (Oriented Bounding Box) |
| **Classes** | 1 class: `['license_plate']` | 2 classes: `['BSD', 'BSV']` (long vs. square plate) |
| **Input Resolution** | `320 × 320` | `640 × 640` |
| **Geometric Rectification** | None (axis-aligned bounding box crop) | 4-point perspective transform (`order_points` + `cv2.warpPerspective`) |
| **Preprocessing** | 5% border trim → Grayscale → `cv2.equalizeHist` → 2× `INTER_CUBIC` | 5% border trim → RGB 2× `INTER_CUBIC` |
| **OCR Engine** | `EasyOCR` (`allowlist=0-9A-Z`, `width_ths=0.9`, `ycenter_ths=0.3`) | `PaddleOCR` (`use_angle_cls=True`, `lang='en'`, GPU) |
| **Two-Line Parsing** | Split at crop midpoint (`h / 2`) or dynamic `y_max - y_min > 20` | Dynamic split when `y_max - y_min > 20`, left-to-right X-sort per line |
| **Post-Processing** | Vietnamese plate structure normalization (`2 digits + 1–2 letters + 4–5 digits`) & confusion-pair correction (`O→0, I→1, Z→2, S→5, B→8`) | Alphanumeric filtering & uppercase normalization |

---

### 3. Datasets & Annotations

> **Note:** Raw datasets and trained weights are excluded from Git via `.gitignore` due to storage limits. Directory layouts match the configuration files in `license-plate-recognition/`.

| Dataset Role | Local Path (Expected) | Format | Classes | Split (`train / val / test`) |
| :--- | :--- | :--- | :--- | :--- |
| **Detection v1 (HBB)** | `archive (1) copy/` (`data.yaml`) | YOLO HBB (`class cx cy w h`) | `license_plate` (1) | `TBD / TBD / TBD` |
| **Detection v2 (OBB)** | `archive (2)/` (`data_obb.yaml`) | YOLO OBB (`class x1 y1 x2 y2 x3 y3 x4 y4`) | `BSD`, `BSV` (2) | `TBD / TBD / —` |
| **OCR Benchmark** | `archive (1)/biensoxemayhon100bien/` | Cropped plate images + `.txt` ground truth | Vietnamese motorbike plates | `TBD` images |

---

### 4. Experimental Setup & Hyperparameters

- **Environment:** Python 3.11, PyTorch with CUDA 12.8 (`setup_venv.ps1`), `ultralytics>=8.0.0`, `easyocr>=1.7.0`, `paddlepaddle` + `paddleocr`, `opencv-python>=4.8.0`.
- **Hardware:** `TBD` (e.g., NVIDIA RTX GPU, VRAM, CPU).

| Hyperparameter | `train.py` (YOLOv8n HBB) | `train_obb.py` (YOLOv8n-OBB) |
| :--- | :--- | :--- |
| Pretrained Weights | `yolov8n.pt` (6.25 MB) | `yolov8n-obb.pt` (6.26 MB) |
| Epochs | `50` | `50` |
| Early Stopping (`patience`) | `10` | `10` |
| Image Size (`imgsz`) | `320` | `640` |
| Batch Size (`batch`) | `8` | `8` |
| Mixed Precision (`amp`) | `False` | `False` |
| Device / Workers | `device=0`, `workers=0` | `device=0`, `workers=0` |
| Inference Confidence (`conf`) | `0.5` | `0.5` |

---

### 5. Experimental Results

> **Scientific Integrity Note:** Trained run logs (`license-plate-recognition/runs/*/results.csv`) and evaluation outputs (`result.txt`) are ignored by `.gitignore` and stored locally on the training workstation. Cells marked `TBD` await direct insertion from the verified training/evaluation logs—no synthetic or estimated metrics are fabricated here.

#### Table 1 — License Plate Detection Performance

| Model | Task | Input Size | Precision (%) | Recall (%) | mAP@0.5 (%) | mAP@0.5:0.95 (%) | Inference Time (ms/img) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `YOLOv8n` (v1) | HBB (1 class) | `320 × 320` | `TBD` | `TBD` | `TBD` | `TBD` | `TBD` |
| `YOLOv8n-OBB` (v2) | OBB (`BSD`, `BSV`) | `640 × 640` | `TBD` | `TBD` | `TBD` | `TBD` | `TBD` |

#### Table 2 — OCR Recognition Accuracy (`evaluate_ocr.py`)

| Pipeline Variant | Dataset | Samples ($N$) | Exact-Match Accuracy (%) | Character Error Rate — CER (%) | Avg. OCR Latency (ms) |
| :--- | :--- | :---: | :---: | :---: | :---: |
| v1: EasyOCR (raw crop) | `biensoxemayhon100bien` | `TBD` | `TBD` | `TBD` | `TBD` |
| v1: EasyOCR + `preprocess_plate` + `normalize_plate` | `biensoxemayhon100bien` | `TBD` | `TBD` | `TBD` | `TBD` |
| v2: OBB Deskew (`warpPerspective`) + PaddleOCR | `biensoxemayhon100bien` | `TBD` | `TBD` | `TBD` | `TBD` |

#### Qualitative Error Analysis

Observed failure modes documented during testing:
1. **Nighttime headlight glare:** Specular reflection saturates the white plate background, erasing strokes before OCR.
2. **Severe perspective tilt (v1 limitation):** Axis-aligned crops include background clutter (bumper/frame) and skewed glyphs; addressed in v2 via OBB 4-corner homography rectification (`crop_obb`).
3. **Occlusion & wear:** Mud, bolts, or faded ink trigger confusion between structurally similar characters (`0/O`, `1/I`, `2/Z`, `5/S`, `8/B`), partially mitigated by `CHAR_FIX` in `normalize_plate`.
4. **Non-standard decorative fonts:** Custom aftermarket fonts deviate from standard Vietnamese plate typography.

---

### 6. Reproducibility

#### Installation

```bash
# Windows (automated Python 3.11 + PyTorch CUDA 12.8 setup)
.\setup_venv.ps1

# Or manual installation (Linux / macOS / Windows)
cd license-plate-recognition
pip install -r requirements.txt
# For v2 (OBB + PaddleOCR), additionally install:
pip install paddlepaddle paddleocr
```

#### Training

```bash
cd license-plate-recognition

# v1: Train YOLOv8n (HBB)
python train.py

# v2: Train YOLOv8n-OBB (BSD / BSV)
python train_obb.py
```

#### Inference & Evaluation

```bash
cd license-plate-recognition

# v1: Image / folder inference (YOLOv8n + EasyOCR)
python detect.py --weights runs/license_plate/weights/best.pt --source path/to/image.jpg --conf 0.5 --show

# v2: Image / folder inference (YOLOv8n-OBB + Perspective Deskew + PaddleOCR)
python detect_v2.py --weights runs/license_plate_obb/weights/best.pt --source path/to/folder --conf 0.5 --save-dir output_v2

# Real-time webcam inference
python cam.py      # v1
python cam_v2.py   # v2

# OCR exact-match benchmark
python evaluate_ocr.py
```

---

### 7. Repository Structure & Interactive Web Demo

```text
License-Plate-Recognition-System/
├── license-plate-recognition/   # Core research pipeline (YOLOv8/OBB + EasyOCR/PaddleOCR)
│   ├── data.yaml                # HBB dataset config (1 class: license_plate)
│   ├── data_obb.yaml            # OBB dataset config (2 classes: BSD, BSV)
│   ├── train.py / train_obb.py  # Fine-tuning scripts (v1 HBB / v2 OBB)
│   ├── detect.py / detect_v2.py # Image/folder inference + perspective deskew
│   ├── cam.py / cam_v2.py       # Real-time webcam inference
│   ├── evaluate_ocr.py          # Quantitative OCR accuracy benchmark + VN post-processing
│   └── requirements.txt
├── web/                         # Static interactive landing ("Night Chase") + browser OCR workbench
├── hf-space/                    # Mirror deployment for Hugging Face Static Space
└── setup_venv.ps1               # Windows CUDA 12.8 environment bootstrap script
```

**Live Demos (Browser-Only Approximation):**
- Interactive showcase & workbench: https://hoang-plates.pages.dev
- Hugging Face Static Space mirror: https://huyahahdq23123-plates-yolo-ocr.static.hf.space

> **Deployment Distinction:** To remain accessible on free static hosting without a GPU backend, `web/app/` and `hf-space/` execute a lightweight client-side pipeline (**heuristic bright-blob/edge ROI detection → canvas preprocessing → Tesseract.js**). Full `YOLOv8-OBB + PaddleOCR` evaluation must be executed locally via `license-plate-recognition/`.

---

### 8. Limitations & Future Work

- **Unified evaluation harness:** Extend `evaluate_ocr.py` to evaluate v2 (`detect_v2.py`) end-to-end with both **Exact-Match Accuracy** and **Character Error Rate (CER)**, plus per-class AP breakdown for `BSD` vs. `BSV`.
- **VN post-processing in v2:** Port the Vietnamese plate schema validator (`normalize_plate`) from `evaluate_ocr.py` into `detect_v2.py` to handle both 8-character and 9-character (5-digit suffix) Vietnamese plates.
- **Model release:** Publish fine-tuned weights (`best.pt`) via GitHub Releases or Hugging Face Hub for one-command reproducibility.
- **Temporal voting for video:** Add multi-frame tracking (ByteTrack / BoT-SORT) and character-level majority voting in `cam_v2.py` to stabilize real-time webcam predictions.

---

### 9. References & Citation

1. Jocher, G., Chaurasia, A., & Qiu, J. (2023). *Ultralytics YOLOv8*. https://github.com/ultralytics/ultralytics
2. Du, Y., Li, C., Guo, R., et al. (2020). *PP-OCR: A Practical Ultra Lightweight OCR System*. arXiv:2009.09941.
3. JaidedAI. *EasyOCR*. https://github.com/JaidedAI/EasyOCR

```bibtex
@misc{tran2026vn_anpr,
  author       = {Tran, Huy Hoang},
  title        = {Vietnamese License Plate Recognition System: YOLOv8-OBB with Perspective Rectification and Two-Line OCR},
  year         = {2026},
  publisher    = {GitHub},
  howpublished = {\url{https://github.com/hoang-IT-eng/License-Plate-Recognition-System}}
}
```

---

<a id="tiếng-việt"></a>

## 🇻🇳 Tiếng Việt

### 1. Tóm tắt (Abstract)

Bài toán nhận diện biển số xe tự động (ANPR — *Automatic Number Plate Recognition*) trong điều kiện giao thông Việt Nam có nhiều đặc thù: tồn tại đồng thời biển dài 1 dòng (`BSD` — *Biển số dài*) và biển vuông 2 dòng (`BSV` — *Biển số vuông*), góc chụp nghiêng từ camera cổng/bãi xe, độ tương phản thấp và hiện tượng lóa đèn ban đêm.

Kho mã nguồn này trình bày hệ thống ANPR hai giai đoạn theo hướng nghiên cứu có khả năng tái lập, phát triển qua hai thế hệ:
- **Pipeline v1 (Baseline):** Phát hiện vùng biển số dạng khung bao ngang (HBB) bằng `YOLOv8n` tinh chỉnh, tiền xử lý ảnh xám + cân bằng lược đồ sáng (`equalizeHist`), nhận dạng ký tự bằng `EasyOCR` với tập ký tự cho phép (`A–Z`, `0–9`), tách 2 dòng theo tọa độ Y và chuẩn hóa khuôn biển số Việt Nam (`normalize_plate`).
- **Pipeline v2 (Đề xuất):** Phát hiện khung bao xoay (OBB) bằng `YOLOv8n-OBB` phân loại trực tiếp `BSD` và `BSV`, hiệu chỉnh phối cảnh 4 điểm góc (`cv2.warpPerspective`) để nắn phẳng biển số nghiêng, phóng đại 2× bằng nội suy `INTER_CUBIC`, và đọc ký tự bằng `PaddleOCR` có phân loại góc xoay kèm tách 2 dòng động.

Ngoài phần lõi nghiên cứu (`license-plate-recognition/`), repo còn tích hợp bản web demo tĩnh (`web/`, `hf-space/`) giúp trải nghiệm trực tiếp trên trình duyệt mà không cần GPU.

---

### 2. Phương pháp luận & Kiến trúc hệ thống

```mermaid
flowchart LR
    A["Ảnh / Khung hình đầu vào"] --> B1["v1: YOLOv8n (HBB)<br/>1 lớp: license_plate"]
    A --> B2["v2: YOLOv8n-OBB<br/>2 lớp: BSD, BSV"]

    B1 --> C1["Cắt khung ngang<br/>+ Bỏ 5% viền<br/>+ Ảnh xám + HistEq<br/>+ Phóng đại 2x Bicubic"]
    B2 --> C2["Sắp xếp 4 góc (TL,TR,BR,BL)<br/>+ Biến đổi phối cảnh (Deskew)<br/>+ Bỏ 5% viền<br/>+ Phóng đại 2x Bicubic"]

    C1 --> D1["EasyOCR (A-Z, 0-9)<br/>+ Tách 2 dòng<br/>+ Chuẩn hóa biển VN / CHAR_FIX"]
    C2 --> D2["PaddleOCR (use_angle_cls)<br/>+ Tách 2 dòng động<br/>(Δy > 20px)"]

    D1 --> E["Chuỗi biển số nhận diện<br/>VD: 51G88899 / 29B155555"]
    D2 --> E
```

#### So sánh kỹ thuật giữa Pipeline v1 và Pipeline v2

| Thành phần | Pipeline v1 (Baseline) | Pipeline v2 (Đề xuất) |
| :--- | :--- | :--- |
| **Mã nguồn** | `train.py`, `detect.py`, `cam.py`, `evaluate_ocr.py` | `train_obb.py`, `detect_v2.py`, `cam_v2.py` |
| **Mô hình phát hiện** | `YOLOv8n` (Khung bao ngang — HBB) | `YOLOv8n-OBB` (Khung bao xoay — OBB) |
| **Số lớp nhãn** | 1 lớp: `['license_plate']` | 2 lớp: `['BSD', 'BSV']` (biển dài / biển vuông) |
| **Kích thước ảnh vào** | `320 × 320` | `640 × 640` |
| **Hiệu chỉnh hình học** | Không (cắt trực tiếp theo bbox chữ nhật ngang) | Biến đổi phối cảnh 4 điểm (`order_points` + `cv2.warpPerspective`) |
| **Tiền xử lý ảnh crop** | Cắt 5% viền → Grayscale → `cv2.equalizeHist` → Phóng 2× `INTER_CUBIC` | Cắt 5% viền → Ảnh màu phóng 2× `INTER_CUBIC` |
| **Bộ đọc OCR** | `EasyOCR` (`allowlist=0-9A-Z`, `width_ths=0.9`, `ycenter_ths=0.3`) | `PaddleOCR` (`use_angle_cls=True`, `lang='en'`, GPU) |
| **Xử lý biển 2 dòng** | Chia theo trung điểm chiều cao (`h / 2`) hoặc ngưỡng `y_max - y_min > 20` | Tự động tách 2 dòng khi `y_max - y_min > 20`, sắp xếp trái → phải theo trục X |
| **Hậu xử lý** | Chuẩn hóa khuôn biển VN (`2 số + 1–2 chữ + 4–5 số`) & sửa cặp ký tự dễ nhầm (`O→0, I→1, Z→2, S→5, B→8`) | Lọc ký tự chữ-số (`isalnum`) & viết hoa |

---

### 3. Tập dữ liệu (Datasets)

> **Lưu ý:** Bộ dữ liệu thô và trọng số sau huấn luyện không đưa lên Git (đã cấu hình trong `.gitignore`) do dung lượng lớn. Cấu trúc thư mục khớp với các file cấu hình trong `license-plate-recognition/`.

| Vai trò dữ liệu | Đường dẫn cục bộ | Định dạng nhãn | Lớp nhãn | Phân chia (`train / val / test`) |
| :--- | :--- | :--- | :--- | :--- |
| **Phát hiện v1 (HBB)** | `archive (1) copy/` (`data.yaml`) | YOLO HBB (`class cx cy w h`) | `license_plate` (1) | `TBD / TBD / TBD` |
| **Phát hiện v2 (OBB)** | `archive (2)/` (`data_obb.yaml`) | YOLO OBB (`class x1 y1 ... x4 y4`) | `BSD`, `BSV` (2) | `TBD / TBD / —` |
| **Đánh giá OCR** | `archive (1)/biensoxemayhon100bien/` | Ảnh biển số đã cắt + file nhãn `.txt` | Biển số xe máy Việt Nam | `TBD` ảnh |

---

### 4. Thiết lập thực nghiệm & Siêu tham số

- **Môi trường phần mềm:** Python 3.11, PyTorch CUDA 12.8 (`setup_venv.ps1`), `ultralytics>=8.0.0`, `easyocr>=1.7.0`, `paddlepaddle` + `paddleocr`, `opencv-python>=4.8.0`.
- **Phần cứng huấn luyện:** `TBD` (ví dụ: GPU NVIDIA RTX, dung lượng VRAM, CPU).

| Siêu tham số | `train.py` (YOLOv8n HBB) | `train_obb.py` (YOLOv8n-OBB) |
| :--- | :--- | :--- |
| Trọng số khởi tạo | `yolov8n.pt` (6.25 MB) | `yolov8n-obb.pt` (6.26 MB) |
| Số epoch (`epochs`) | `50` | `50` |
| Dừng sớm (`patience`) | `10` | `10` |
| Kích thước ảnh (`imgsz`) | `320` | `640` |
| Kích thước lô (`batch`) | `8` | `8` |
| Độ chính xác hỗn hợp (`amp`) | `False` | `False` |
| Thiết bị / Workers | `device=0`, `workers=0` | `device=0`, `workers=0` |
| Ngưỡng tin cậy suy luận (`conf`) | `0.5` | `0.5` |

---

### 5. Kết quả thực nghiệm

> **Nguyên tắc trung thực khoa học:** Các file log huấn luyện (`license-plate-recognition/runs/*/results.csv`) và kết quả đánh giá (`result.txt`) nằm trong `.gitignore` trên máy huấn luyện cục bộ. Các ô ghi `TBD` chờ điền trực tiếp từ số liệu đo thực tế — tuyệt đối không ước lượng hay tự tạo số liệu giả.

#### Bảng 1 — Kết quả phát hiện vùng biển số (Detection)

| Mô hình | Tác vụ | Kích thước ảnh | Precision (%) | Recall (%) | mAP@0.5 (%) | mAP@0.5:0.95 (%) | Thời gian suy luận (ms/ảnh) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `YOLOv8n` (v1) | HBB (1 lớp) | `320 × 320` | `TBD` | `TBD` | `TBD` | `TBD` | `TBD` |
| `YOLOv8n-OBB` (v2) | OBB (`BSD`, `BSV`) | `640 × 640` | `TBD` | `TBD` | `TBD` | `TBD` | `TBD` |

#### Bảng 2 — Độ chính xác nhận dạng ký tự OCR (`evaluate_ocr.py`)

| Biến thể Pipeline | Tập kiểm thử | Số mẫu ($N$) | Chính xác toàn chuỗi — Exact-Match (%) | Tỷ lệ lỗi ký tự — CER (%) | Độ trễ OCR TB (ms) |
| :--- | :--- | :---: | :---: | :---: | :---: |
| v1: EasyOCR (ảnh crop thô) | `biensoxemayhon100bien` | `TBD` | `TBD` | `TBD` | `TBD` |
| v1: EasyOCR + `preprocess_plate` + `normalize_plate` | `biensoxemayhon100bien` | `TBD` | `TBD` | `TBD` | `TBD` |
| v2: OBB Deskew (`warpPerspective`) + PaddleOCR | `biensoxemayhon100bien` | `TBD` | `TBD` | `TBD` | `TBD` |

#### Phân tích lỗi định tính (Error Analysis)

Các tình huống suy giảm độ chính xác ghi nhận được trong quá trình kiểm thử:
1. **Lóa đèn pha ban đêm:** Phản xạ ánh sáng mạnh làm cháy trắng nền biển, mất nét ký tự trước khi vào bước OCR.
2. **Biển số nghiêng mạnh (hạn chế của v1):** Khung cắt chữ nhật ngang chứa nhiều nền nhiễu (cản xe, viền biển) và ký tự bị méo nghiêng; được cải thiện ở v2 nhờ phát hiện 4 góc OBB và nắn thẳng phối cảnh (`crop_obb`).
3. **Bùn đất, ốc vít & bong tróc sơn:** Gây nhầm lẫn các cặp ký tự gần giống (`0/O`, `1/I`, `2/Z`, `5/S`, `8/B`), được giảm thiểu một phần bằng bảng sửa lỗi `CHAR_FIX` trong `normalize_plate`.
4. **Phông chữ trang trí không chuẩn:** Biển ép kiểu chữ lạ nằm ngoài phân phối huấn luyện của bộ đọc OCR.

---

### 6. Hướng dẫn tái lập thực nghiệm

#### Cài đặt môi trường

```bash
# Windows (tự động tạo venv Python 3.11 + PyTorch CUDA 12.8)
.\setup_venv.ps1

# Hoặc cài đặt thủ công (Linux / macOS / Windows)
cd license-plate-recognition
pip install -r requirements.txt
# Với pipeline v2 (OBB + PaddleOCR), cài thêm:
pip install paddlepaddle paddleocr
```

#### Huấn luyện mô hình

```bash
cd license-plate-recognition

# v1: Huấn luyện YOLOv8n (HBB)
python train.py

# v2: Huấn luyện YOLOv8n-OBB (BSD / BSV)
python train_obb.py
```

#### Suy luận & Đánh giá

```bash
cd license-plate-recognition

# v1: Nhận diện trên ảnh / thư mục (YOLOv8n + EasyOCR)
python detect.py --weights runs/license_plate/weights/best.pt --source path/to/image.jpg --conf 0.5 --show

# v2: Nhận diện trên ảnh / thư mục (YOLOv8n-OBB + Nắn phẳng phối cảnh + PaddleOCR)
python detect_v2.py --weights runs/license_plate_obb/weights/best.pt --source path/to/folder --conf 0.5 --save-dir output_v2

# Nhận diện thời gian thực qua webcam
python cam.py      # v1
python cam_v2.py   # v2

# Đánh giá độ chính xác OCR toàn chuỗi
python evaluate_ocr.py
```

---

### 7. Cấu trúc kho mã nguồn & Bản Demo trực tuyến

```text
License-Plate-Recognition-System/
├── license-plate-recognition/   # Pipeline nghiên cứu lõi (YOLOv8/OBB + EasyOCR/PaddleOCR)
│   ├── data.yaml                # Cấu hình dataset HBB (1 lớp: license_plate)
│   ├── data_obb.yaml            # Cấu hình dataset OBB (2 lớp: BSD, BSV)
│   ├── train.py / train_obb.py  # Script huấn luyện (v1 HBB / v2 OBB)
│   ├── detect.py / detect_v2.py # Suy luận ảnh/thư mục + biến đổi phối cảnh
│   ├── cam.py / cam_v2.py       # Suy luận webcam thời gian thực
│   ├── evaluate_ocr.py          # Script đánh giá độ chính xác OCR + hậu xử lý biển VN
│   └── requirements.txt
├── web/                         # Trang giới thiệu tĩnh ("Night Chase") + giao diện OCR trình duyệt
├── hf-space/                    # Bản triển khai dự phòng trên Hugging Face Static Space
└── setup_venv.ps1               # Script khởi tạo môi trường CUDA 12.8 trên Windows
```

**Bản Demo trực tuyến (phiên bản nhẹ chạy trên trình duyệt):**
- Giao diện tương tác & workbench: https://hoang-plates.pages.dev
- Bản sao trên Hugging Face Static Space: https://huyahahdq23123-plates-yolo-ocr.static.hf.space

> **Phân tách rõ giữa Demo và Nghiên cứu:** Để vận hành miễn phí trên hạ tầng tĩnh không có GPU, `web/app/` và `hf-space/` sử dụng nhánh nhẹ chạy phía trình duyệt (**dò ROI heuristic theo vùng sáng/cạnh → tiền xử lý canvas → Tesseract.js**). Để chạy đầy đủ mô hình nghiên cứu `YOLOv8-OBB + PaddleOCR`, vui lòng thực thi cục bộ trong thư mục `license-plate-recognition/`.

---

### 8. Hạn chế & Hướng phát triển

- **Chuẩn hóa khung đánh giá chung:** Mở rộng `evaluate_ocr.py` để đo trực tiếp cả v2 (`detect_v2.py`) theo hai chỉ số **Exact-Match Accuracy** và **CER**, đồng thời tách AP riêng cho hai lớp `BSD` và `BSV`.
- **Tích hợp hậu xử lý biển VN cho v2:** Chuyển hàm chuẩn hóa khuôn biển (`normalize_plate`) vào `detect_v2.py` và mở rộng hỗ trợ đầy đủ cả biển 8 ký tự lẫn biển 9 ký tự (5 số đuôi).
- **Công bố trọng số mô hình:** Đính kèm trọng số `best.pt` qua GitHub Releases hoặc Hugging Face Hub để người đọc tái lập nhanh chỉ bằng một lệnh.
- **Ổn định nhận diện video:** Tích hợp thuật toán theo dõi đa đối tượng (ByteTrack / BoT-SORT) và bầu chọn ký tự qua nhiều khung hình trong `cam_v2.py`.

---

### 9. Tài liệu tham khảo & Trích dẫn

1. Jocher, G., Chaurasia, A., & Qiu, J. (2023). *Ultralytics YOLOv8*. https://github.com/ultralytics/ultralytics
2. Du, Y., Li, C., Guo, R., et al. (2020). *PP-OCR: A Practical Ultra Lightweight OCR System*. arXiv:2009.09941.
3. JaidedAI. *EasyOCR*. https://github.com/JaidedAI/EasyOCR

---

*Author / Tác giả: Trần Huy Hoàng (2026)*
