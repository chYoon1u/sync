CREATE TABLE user_account (
    id UUID PRIMARY KEY,
    subject TEXT NOT NULL UNIQUE CHECK (btrim(subject) <> ''),
    display_name TEXT NOT NULL CHECK (btrim(display_name) <> ''),
    email TEXT NOT NULL CHECK (btrim(email) <> ''),
    profile_image_url TEXT
);
