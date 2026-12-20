import time


def verified(site, credentials):
    email = credentials["name"] + "@example.org"
    with site.db() as c:
        c.execute(
            "INSERT INTO registration_codes(email,token,sent) VALUES(?,?,?)",
            (email, site.cipher.encrypt(f"{email}:012345".encode()), time.time()),
        )
    return {**credentials, "email": email, "code": "012345"}
