.PHONY: build run install bootstrap-user doctor test test-sdk fmt fmt-check up down supply-chain-tools image-sign image-verify image-sbom image-scan

build:
	go build -o bin/archon-api ./cmd/archon-api
	go build -o bin/archon ./cmd/archon

run:
	go run ./cmd/archon-api

install:
	go run ./cmd/archon install $(ARGS)

bootstrap-user:
	go run ./cmd/archon bootstrap-user $(ARGS)
doctor:
	go run ./cmd/archon doctor $(ARGS)
test:
	go test ./...

test-sdk:
	python3 -m unittest discover -s sdk/python/tests -p 'test_*.py' -v

fmt:
	gofmt -w $$(find . -type f -name '*.go' -not -path './vendor/*')

fmt-check:
	test -z "$$(gofmt -l $$(find . -type f -name '*.go' -not -path './vendor/*'))"

up:
	docker compose -f deploy/docker-compose.yml up --build

down:
	docker compose -f deploy/docker-compose.yml down

supply-chain-tools:
	./scripts/supply-chain.sh check-tools

image-sign:
	@test -n "$(IMAGE)" || (echo 'IMAGE is required' >&2; exit 2)
	./scripts/supply-chain.sh sign "$(IMAGE)"

image-verify:
	@test -n "$(IMAGE)" || (echo 'IMAGE is required' >&2; exit 2)
	./scripts/supply-chain.sh verify "$(IMAGE)"

image-sbom:
	@test -n "$(IMAGE)" || (echo 'IMAGE is required' >&2; exit 2)
	./scripts/supply-chain.sh sbom "$(IMAGE)" "$(if $(OUTPUT),$(OUTPUT),artifacts/$(subst /,_,$(IMAGE)).cdx.json)"

image-scan:
	@test -n "$(IMAGE)" || (echo 'IMAGE is required' >&2; exit 2)
	./scripts/supply-chain.sh scan "$(IMAGE)"
