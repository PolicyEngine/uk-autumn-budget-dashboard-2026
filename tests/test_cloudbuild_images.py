"""Every Cloud Build step on Google's Cloud SDK image runs one fixed build
of it, named by digest: Google Cloud SDK 591.0.0, which has Python 3.13.5
at /usr/bin/python3. The steps' scripts call python3.

The tag cloud-sdk:slim moves to each new build of the image. The build of
SDK 594.0.1 has no python3 on the PATH, and on 2 December 2026 the first
deploy of scottish-budget-api-2027 stopped in deploy-candidate with
"python3: command not found". A step that names the tag picks up the next
such change without notice.
"""

from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
PIPELINES = ("cloudbuild.yaml", "cloudbuild-rollback.yaml")
# cloud-sdk:slim as published on 3 November 2026: SDK 591.0.0, Python 3.13.5
CLOUD_SDK_IMAGE = (
    "gcr.io/google.com/cloudsdktool/cloud-sdk"
    "@sha256:b38f2881552c3054d140c8eeb4ad88bdc0eb4deeeb38507c5dac1403adc3ee64"
)


def pipeline_steps(pipeline: str) -> list[dict]:
    return yaml.safe_load((ROOT / pipeline).read_text())["steps"]


@pytest.mark.parametrize("pipeline", PIPELINES)
def test_every_cloud_sdk_step_runs_the_pinned_build(pipeline):
    image_by_step = {
        step["id"]: step["name"]
        for step in pipeline_steps(pipeline)
        if "cloudsdktool" in step["name"]
    }
    assert image_by_step, f"{pipeline} has no Cloud SDK step"
    assert image_by_step == dict.fromkeys(image_by_step, CLOUD_SDK_IMAGE)


@pytest.mark.parametrize("pipeline", PIPELINES)
def test_every_step_that_calls_python3_runs_the_pinned_build(pipeline):
    image_by_step = {
        step["id"]: step["name"]
        for step in pipeline_steps(pipeline)
        if "python3" in " ".join(step.get("args", []))
    }
    assert image_by_step, f"{pipeline} has no step that calls python3"
    assert image_by_step == dict.fromkeys(image_by_step, CLOUD_SDK_IMAGE)
