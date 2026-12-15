package evolith.sdlc.coverage_test

import rego.v1

import data.evolith.sdlc.coverage

test_coverage_above_threshold_is_allowed if {
	coverage.allow with input as {"satellite": {"testing": {"businessLogicCoverage": 85}}}
}

test_coverage_at_threshold_is_allowed if {
	coverage.allow with input as {"satellite": {"testing": {"businessLogicCoverage": 80}}}
}

test_coverage_below_threshold_is_not_allowed if {
	not coverage.allow with input as {"satellite": {"testing": {"businessLogicCoverage": 75}}}
}

test_coverage_zero_is_not_allowed if {
	not coverage.allow with input as {"satellite": {"testing": {"businessLogicCoverage": 0}}}
}

test_violations_produced_when_below_threshold if {
	violations := coverage.violations with input as {"satellite": {"testing": {"businessLogicCoverage": 50}}}
	count(violations) > 0
}

test_no_violations_when_above_threshold if {
	violations := coverage.violations with input as {"satellite": {"testing": {"businessLogicCoverage": 90}}}
	count(violations) == 0
}

test_fractional_coverage_below_threshold_is_reported if {
	violations := coverage.violations with input as {"satellite": {"testing": {"businessLogicCoverage": 79.5}}}
	some v in violations
	v.id == "QT-01"
	contains(v.message, "79.5")
}
