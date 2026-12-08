"""
Module for secure password hashing using bcrypt.

Aligns with the repository's standard bcrypt dependency.
"""

import bcrypt

DEFAULT_ROUNDS = 12


def hash_password(plain_password: str, rounds: int = DEFAULT_ROUNDS) -> str:
    """
    Hash a plain text password using bcrypt.

    Args:
        plain_password: The user's plain text password.
        rounds: Cost factor for bcrypt salt generation.

    Returns:
        The encoded bcrypt hash string including salt and parameters.
    """
    if not isinstance(plain_password, str) or not plain_password:
        raise ValueError("Password must be a non-empty string.")

    salt = bcrypt.gensalt(rounds=rounds)
    return bcrypt.hashpw(plain_password.encode("utf-8"), salt).decode("utf-8")


def verify_password(password_hash: str, plain_password: str) -> bool:
    """
    Verify a plain text password against a bcrypt hash in constant time.

    Args:
        password_hash: The stored bcrypt hash string.
        plain_password: The candidate plain text password.

    Returns:
        True if the password matches, False otherwise.
    """
    if not isinstance(password_hash, str) or not isinstance(plain_password, str):
        return False

    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), password_hash.encode("utf-8"))
    except ValueError:
        return False


def needs_rehash(password_hash: str, rounds: int = DEFAULT_ROUNDS) -> bool:
    """
    Check if a stored bcrypt hash needs to be recomputed due to a lower cost factor.

    Args:
        password_hash: The stored bcrypt hash string.
        rounds: Target cost factor.

    Returns:
        True if the hash was created with fewer rounds or is invalid.
    """
    if not isinstance(password_hash, str):
        return True

    try:
        parts = password_hash.split("$")
        if len(parts) < 4:
            return True
        current_rounds = int(parts[2])
        return current_rounds < rounds
    except (ValueError, IndexError):
        return True
