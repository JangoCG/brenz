# Releases from your Mac: the same steps as .github/workflows/release.yml (docs/releases.md).
# `make` or `make help` lists the commands.

VERSION ?=
PLATFORM ?= ios
MESSAGE ?= $(shell git log -1 --pretty=%s)

.PHONY: help release-preview release-nightly release-stable runner-preview \
	mobile-testflight mobile-build mobile-submit mobile-update image

help:
	@echo "Desktop + runner (on a Mac, signed with your keychain + polaris-notary profile):"
	@echo "  make release-preview              build everything into dist/release/, publish nothing"
	@echo "  make release-nightly              build + publish a nightly (GitHub release + update feed)"
	@echo "  make release-stable [VERSION=0.2.0]   build + publish stable, then push the version bump to main"
	@echo "  make runner-preview               only the runner binaries (works on Linux too)"
	@echo "  make image [VERSION=…]            build + push the runner Docker image to ghcr.io"
	@echo ""
	@echo "Mobile:"
	@echo "  make mobile-testflight BUILD_NUMBER=…   xcodebuild on this Mac + TestFlight upload, no EAS (needs ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH)"
	@echo "  make mobile-build [PLATFORM=ios|android]   eas build --local, production profile"
	@echo "  make mobile-submit [PLATFORM=ios]          upload the newest local build (TestFlight / Play)"
	@echo "  make mobile-update [MESSAGE=…]             publish an over-the-air update to production"

release-preview:
	scripts/release/local.sh preview

release-nightly:
	scripts/release/local.sh nightly

release-stable:
	scripts/release/local.sh stable $(VERSION)

runner-preview:
	SKIP_DESKTOP=1 scripts/release/local.sh preview

# Multi-arch needs a buildx builder (docker buildx create --use) and `docker login ghcr.io`.
image:
	@test -n "$(VERSION)" || (echo "VERSION=… required, e.g. make image VERSION=0.1.0" && exit 1)
	docker buildx build --platform linux/amd64,linux/arm64 -f apps/server/Dockerfile \
		-t ghcr.io/jangocg/brenz-runner:$(VERSION) \
		$(if $(findstring nightly,$(VERSION)),-t ghcr.io/jangocg/brenz-runner:nightly,-t ghcr.io/jangocg/brenz-runner:latest) \
		--push .

mobile-testflight:
	cd apps/mobile && bun run release:ios

mobile-build:
	cd apps/mobile && APP_VARIANT=production bunx eas-cli build --local --profile production --platform $(PLATFORM) \
		--output ../../dist/mobile/brenz-$(PLATFORM).$(if $(filter ios,$(PLATFORM)),ipa,aab)

mobile-submit:
	cd apps/mobile && bunx eas-cli submit --profile production --platform $(PLATFORM) \
		--path ../../dist/mobile/brenz-$(PLATFORM).$(if $(filter ios,$(PLATFORM)),ipa,aab)

mobile-update:
	cd apps/mobile && APP_VARIANT=production bunx eas-cli update --channel production --environment production \
		--message "$(MESSAGE)" --non-interactive
