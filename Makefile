ifeq ($(OS),Windows_NT)
PY ?= py -3
else
PY ?= $(shell command -v python3.11 2>/dev/null || command -v python3 2>/dev/null || echo python)
endif

.PHONY: dev setup

dev:
	$(PY) scripts/dev.py

setup:
	$(PY) scripts/dev.py --setup-only
