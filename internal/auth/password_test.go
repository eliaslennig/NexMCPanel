package auth

import "testing"

func TestPasswordHashVerify(t *testing.T) {
	hash, err := HashPassword("correct horse battery staple")
	if err != nil {
		t.Fatal(err)
	}
	if !VerifyPassword(hash, "correct horse battery staple") {
		t.Fatal("verify failed for correct password")
	}
	if VerifyPassword(hash, "wrong") {
		t.Fatal("verify succeeded for wrong password")
	}
}

func TestPasswordTooShort(t *testing.T) {
	if _, err := HashPassword("short"); err == nil {
		t.Fatal("expected error for short password")
	}
}

func TestTokenUniqueAndHashed(t *testing.T) {
	t1, err := NewToken()
	if err != nil {
		t.Fatal(err)
	}
	t2, err := NewToken()
	if err != nil {
		t.Fatal(err)
	}
	if t1 == t2 {
		t.Fatal("tokens must be unique")
	}
	if len(t1) != 64 {
		t.Fatalf("expected 64 hex chars, got %d", len(t1))
	}
	h1 := TokenHash(t1)
	if h1 == t1 {
		t.Fatal("token hash must not equal token")
	}
	if TokenHash(t1) != h1 {
		t.Fatal("hash must be deterministic")
	}
}
