//go:build race

package mail

// The race detector makes everything run many times slower.
const raceSlowdown = 20
