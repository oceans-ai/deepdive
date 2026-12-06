# The built-in open-vocabulary detector (the AI plan, F4a; docs/AI.md: the detector contract v1).
# Models (both Apache-2.0), downloaded once at build and kept in the image so an on-prem installation runs offline (docs/AI.md,
# "Where the models come from"):
#   google/owlv2-base-patch16-ensemble   OWLv2 (Google, US): boxes for classes named in words   https://huggingface.co/google/owlv2-base-patch16-ensemble
#   facebook/sam-vit-base                Segment Anything (Meta, US): each box's outline       https://huggingface.co/facebook/sam-vit-base
# PyTorch's CUDA runtime image: the GPU when Docker has one (dev/docker-compose.gpu.yml), else the CPU.
FROM pytorch/pytorch:2.14.1-cuda12.6-cudnn9-runtime

ENV PYTHONUNBUFFERED=True APP_HOME=/svc HF_HOME=/models HF_HUB_OFFLINE=0 PIP_BREAK_SYSTEM_PACKAGES=1
WORKDIR $APP_HOME
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
RUN python -c "from huggingface_hub import snapshot_download as d; d('google/owlv2-base-patch16-ensemble'); d('facebook/sam-vit-base')"
ENV HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1
COPY *.py ./
CMD ["sh", "-c", "exec gunicorn --bind :$PORT --workers 1 --threads 4 --timeout 0 main:app"]
