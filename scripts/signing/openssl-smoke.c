#include <openssl/cms.h>
#include <openssl/crypto.h>
#include <openssl/opensslv.h>
#include <openssl/pkcs12.h>
#include <string.h>

_Static_assert(CMS_CADES != 0, "CMS_CADES is required");

/* Volatile reads keep both link references without calling either operation. */
static int (*volatile cms_final_digest)(CMS_ContentInfo *, const unsigned char *,
                                        unsigned int, BIO *, unsigned int) = CMS_final_digest;
static int (*volatile pkcs12_parse)(PKCS12 *, const char *, EVP_PKEY **, X509 **,
                                   STACK_OF(X509) **) = PKCS12_parse;

int main(void)
{
    if (strcmp(OPENSSL_FULL_VERSION_STR, EXPECTED_OPENSSL_VERSION) != 0)
        return 1;
    if (strcmp(OpenSSL_version(OPENSSL_FULL_VERSION_STRING), EXPECTED_OPENSSL_VERSION) != 0)
        return 2;
    return (cms_final_digest == NULL || pkcs12_parse == NULL) ? 3 : 0;
}
