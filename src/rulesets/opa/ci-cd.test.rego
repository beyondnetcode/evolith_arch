package evolith.ci_cd_test

import rego.v1

import data.evolith.ci_cd

test_ci_compliant_project_has_no_violations if {
	violations := ci_cd.violations with input as {"satellite": {"hasPackageLock": true, "workflows": {"ci.yml": "npm ci\ntests", "audit.yml": "npm audit"}, "hasDependabot": true}, "core": {"hasPackageLock": true}}
	count(violations) == 0
}

test_missing_package_lock_is_rejected if {
	violations := ci_cd.violations with input as {"satellite": {"hasPackageLock": false, "workflows": {}, "hasDependabot": false}, "core": {"hasPackageLock": false}}
	violations[_].id == "DEP-04"
}

test_missing_npm_ci_in_workflow_is_rejected if {
	violations := ci_cd.violations with input as {"satellite": {"hasPackageLock": true, "workflows": {"ci.yml": "npm install"}, "hasDependabot": true}, "core": {"hasPackageLock": true}}
	violations[_].id == "DEP-05"
}

test_missing_dependabot_is_rejected if {
	violations := ci_cd.violations with input as {"satellite": {"hasPackageLock": true, "workflows": {"ci.yml": "npm ci"}, "hasDependabot": false, "hasRenovate": false}, "core": {"hasPackageLock": true, "hasDependabot": false}}
	violations[_].id == "DEP-09"
}

# The Core's lockfile and dependabot.yml say nothing about the satellite.
test_core_lockfile_does_not_satisfy_satellite if {
	violations := ci_cd.violations with input as {"satellite": {"hasPackageLock": false, "workflows": {}, "hasDependabot": true}, "core": {"hasPackageLock": true}}
	violations[_].id == "DEP-04"
}

test_core_dependabot_does_not_satisfy_satellite if {
	violations := ci_cd.violations with input as {"satellite": {"hasPackageLock": true, "workflows": {"ci.yml": "npm ci"}, "hasDependabot": false, "hasRenovate": false}, "core": {"hasPackageLock": true, "hasDependabot": true}}
	violations[_].id == "DEP-09"
}

