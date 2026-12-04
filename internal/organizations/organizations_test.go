package organizations

import "testing"

func TestSlugify(t *testing.T) {
	cases := map[string]string{
		"My Server!":       "my-server",
		"  Hello World  ":  "hello-world",
		"a__b--c":          "a-b-c",
		"Gaming Community": "gaming-community",
		"!!!":              "",
		"Org_2024-Test.Co": "org-2024-testco",
	}
	for in, want := range cases {
		if got := Slugify(in); got != want {
			t.Errorf("Slugify(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestHasRole(t *testing.T) {
	if !HasRole("owner", "admin") {
		t.Error("owner should satisfy admin")
	}
	if !HasRole("admin", "member") {
		t.Error("admin should satisfy member")
	}
	if HasRole("viewer", "member") {
		t.Error("viewer should not satisfy member")
	}
	if HasRole("", "viewer") {
		t.Error("empty role should satisfy nothing")
	}
	if !HasRole("member", "viewer") {
		t.Error("member should satisfy viewer")
	}
}

func TestCanManage(t *testing.T) {
	if !CanManage("admin") || !CanManage("owner") {
		t.Error("admin/owner should manage")
	}
	if CanManage("member") || CanManage("viewer") {
		t.Error("member/viewer should not manage")
	}
}
