.PHONY: setup check bench
NODE = node --disable-warning=ExperimentalWarning

setup: node_modules
node_modules: package.json package-lock.json
	npm ci --no-audit --no-fund
	touch node_modules

check: setup
	node node_modules/typescript/bin/tsc -p .
	$(NODE) --test --test-concurrency=1 'tests/*.test.ts'

bench: setup
	./benchmark/fetch-targets.sh
	$(NODE) benchmark/run.ts
