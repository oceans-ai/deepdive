# The built-in trainer (the AI plan, F4a part 2b; docs/AI.md): detectors fine-tuned on organisations' training sets.
# Its starting weights, downloaded once at build and kept in the image so an on-prem installation trains offline (docs/AI.md,
# "Where the models come from"):
#   Roboflow/rf-detr-medium   RF-DETR medium, COCO-pretrained, Apache-2.0 (Roboflow, US; its backbone DINOv2, Meta, Apache-2.0)
#                             https://huggingface.co/Roboflow/rf-detr-medium
# PyTorch's CUDA runtime image: the GPU when Docker has one (dev/docker-compose.gpu.yml); the CPU trains too, slowly.
FROM pytorch/pytorch:2.14.1-cuda12.6-cudnn9-runtime

ENV PYTHONUNBUFFERED=True APP_HOME=/svc HF_HOME=/models HF_HUB_OFFLINE=0 WORK_DIR=/work PIP_BREAK_SYSTEM_PACKAGES=1
WORKDIR $APP_HOME
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
RUN python -c "from huggingface_hub import snapshot_download as d; d('Roboflow/rf-detr-medium')"
# the checker's image features (checker.py; Meta, Apache-2.0)
RUN python -c "from huggingface_hub import snapshot_download as d; d('facebook/dinov2-small')"
ENV HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1
COPY *.py ./
CMD ["sh", "-c", "exec gunicorn --bind :$PORT --workers 1 --threads 4 --timeout 0 main:app"]
