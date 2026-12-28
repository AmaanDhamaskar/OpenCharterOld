#ifndef OPENCHARTER_BUNDLE_INSPECTION_H
#define OPENCHARTER_BUNDLE_INSPECTION_H

#include <stddef.h>
#include <openssl/pkcs12.h>

#define OC_BUNDLE_MAX_BYTES 65536
#define OC_BUNDLE_MAX_CERTIFICATES 8
#define OC_BUNDLE_PASSWORD_BYTES 64

struct oc_certificate_bundle {
    EVP_PKEY *key;
    X509 *leaf;
    STACK_OF(X509) *chain;
};

/*
 * Inspect in an isolated process with the qualified OpenSSL runtime.
 * Inputs are borrowed. Pass a zero-initialized result and clear it after use.
 * Return 1 for a structurally valid bundle, or 0 with the result empty.
 */
int oc_inspect_bundle(const unsigned char *data, size_t length,
                      const char *password, size_t password_length,
                      struct oc_certificate_bundle *result);

/* Report inspection also requires certificate re-encoding to preserve the bag bytes. */
int oc_inspect_exact_bundle(const unsigned char *data, size_t length,
                            const char *password, size_t password_length,
                            struct oc_certificate_bundle *result);

void oc_certificate_bundle_clear(struct oc_certificate_bundle *bundle);

#endif
