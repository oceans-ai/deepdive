# The llm service (docs/AI.md, "The language model"): vLLM's OpenAI-compatible server, started by the launcher with the
# model the installation's operator chose (the Operator page (Language model)). No model is in the image: the chosen one is
# downloaded on first use, from its maker's repository, into the llm-models volume.
ARG VLLM_IMAGE=vllm/vllm-openai:v0.33.0
FROM ${VLLM_IMAGE}
COPY launcher.py /deepdive/launcher.py
ENTRYPOINT ["python3", "/deepdive/launcher.py"]
