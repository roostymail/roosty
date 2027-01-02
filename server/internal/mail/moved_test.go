package mail

import (
	"reflect"
	"testing"

	"github.com/emersion/go-imap/v2"
)

func TestDestUIDs(t *testing.T) {
	r := func(a, b uint32) imap.UIDRange { return imap.UIDRange{Start: imap.UID(a), Stop: imap.UID(b)} }
	cases := []struct {
		name string
		want int
		set  imap.UIDSet
		out  []uint32
	}{
		{"one message", 1, imap.UIDSet{r(42, 42)}, []uint32{42}},
		{"a range", 3, imap.UIDSet{r(5, 7)}, []uint32{5, 6, 7}},
		{"a range written backwards", 3, imap.UIDSet{r(7, 5)}, []uint32{5, 6, 7}},
		{"several ranges", 4, imap.UIDSet{r(5, 6), r(9, 9), r(20, 20)}, []uint32{5, 6, 9, 20}},
		{"the top of the range of ids", 2, imap.UIDSet{r(4294967294, 4294967295)}, []uint32{4294967294, 4294967295}},
		// A server that answers with anything but one new id for each message
		// moved is not believed: better no undo than an undo on other messages.
		{"nothing", 2, nil, nil},
		{"fewer ids than messages", 3, imap.UIDSet{r(5, 6)}, nil},
		{"more ids than messages", 1, imap.UIDSet{r(5, 6)}, nil},
		{"every id there is", 3, imap.UIDSet{r(1, 4294967295)}, nil},
		{"many huge ranges", 3, imap.UIDSet{r(1, 4294967295), r(1, 4294967295), r(1, 4294967295)}, nil},
		{"an open range", 2, imap.UIDSet{r(5, 0)}, nil},
		{"a star", 1, imap.UIDSet{r(0, 0)}, nil},
		{"the same id twice", 2, imap.UIDSet{r(5, 5), r(5, 5)}, nil},
		{"no messages asked", 0, imap.UIDSet{r(5, 5)}, nil},
		{"no messages and no ids", 0, nil, nil},
		{"a count that makes no sense", -1, nil, nil},
	}
	for _, c := range cases {
		if got := destUIDs(c.want, c.set); !reflect.DeepEqual(got, c.out) {
			t.Errorf("%s: destUIDs(%d, %v) = %v, want %v", c.name, c.want, c.set, got, c.out)
		}
	}
}

// A set far larger than the messages moved is refused before it is expanded:
// the answer of a mail server must not decide how much memory is used.
func TestDestUIDs_DoesNotExpandWhatItWillRefuse(t *testing.T) {
	set := imap.UIDSet{imap.UIDRange{Start: 1, Stop: 900000}}
	allocs := testing.AllocsPerRun(20, func() {
		if got := destUIDs(2, set); got != nil {
			t.Fatalf("destUIDs(2, 1:900000) = %d ids, want none", len(got))
		}
	})
	if allocs > 2 {
		t.Errorf("refusing a large set took %.0f allocations, want it refused without being expanded", allocs)
	}
}
