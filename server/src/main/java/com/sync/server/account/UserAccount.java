package com.sync.server.account;

import java.util.UUID;

public record UserAccount(UUID id, String displayName, String email, String profileImageUrl) {}
