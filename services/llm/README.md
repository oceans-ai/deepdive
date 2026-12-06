# Language model service

Serves the installation's language model through vLLM's OpenAI-compatible API (port 5019). `launcher.py` asks the
platform API which model the operator chose (the Operator page (Language model); `functions/src/api/llm.ts`), downloads only
that one from its maker's repository into `HF_HOME` (the `llm-models` volume), and starts vLLM with it. Choosing
another model downloads it while the current one keeps answering, then swaps them.

- `Dockerfile`: the launcher on a vLLM image. The standard vLLM image is `RUNTIME=vllm` (service `llm`). Swiss AI's
  own vLLM build is `RUNTIME=apertus-1.5` (service `llm-apertus15`, `VLLM_IMAGE=ghcr.io/swiss-ai/vllm_apertus_1.5_release:latest-amd64`),
  which Apertus 1.5 needs until standard vLLM supports it.
- `HF_TOKEN`: only for gated models (Apertus 1.5): a Hugging Face account that accepted the model's terms.
- `LLM_CONTEXT` (16384), `LLM_GPU_SHARE` (0.85), `LLM_EXTRA_ARGS`: for small or shared GPUs.
- The list of models, with their licences, sizes and GPU needs, is `functions/src/llm-catalogue.ts`.
