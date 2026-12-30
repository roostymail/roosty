package main

import "testing"

func TestEnvInt(t *testing.T) {
	cases := []struct {
		value   string
		want    int
		wantErr bool
	}{
		{"", 0, false},
		{"5", 5, false},
		{"1", 1, false},
		{"10", 10, false},
		{"0", 0, true},
		{"11", 0, true},
		{"-3", 0, true},
		{"abc", 0, true},
		{"5 ", 0, true},
		{"1e1", 0, true},
		{"99999999999999999999", 0, true},
	}
	for _, c := range cases {
		t.Setenv("ROOSTY_TEST_NUMBER", c.value)
		got, err := envInt("ROOSTY_TEST_NUMBER", 1, 10)
		if got != c.want || (err != nil) != c.wantErr {
			t.Errorf("envInt(%q) = %d, %v; want %d, error=%v", c.value, got, err, c.want, c.wantErr)
		}
	}
}
