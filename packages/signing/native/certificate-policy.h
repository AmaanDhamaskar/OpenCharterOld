#ifndef OPENCHARTER_CERTIFICATE_POLICY_H
#define OPENCHARTER_CERTIFICATE_POLICY_H

#include <time.h>

#include "bundle-inspection.h"

#define OC_SEAL_FINGERPRINT_BYTES 32
#define OC_SEAL_RSA_MAX_BITS 4096

/*
 * Use only with a bundle returned by oc_inspect_bundle in the same isolated
 * process. Inputs are borrowed. The caller supplies the evaluation time.
 * expected_length must be 32 for a pin or zero with a NULL pointer for discovery.
 * On success, output contains just the SHA-256 fingerprint of the leaf DER.
 * On failure, return 0 and clear output. This checks suitability only.
 */
int oc_check_seal_certificate(const struct oc_certificate_bundle *bundle,
                              time_t verification_time,
                              const unsigned char *expected, size_t expected_length,
                              unsigned char output[OC_SEAL_FINGERPRINT_BYTES]);

struct oc_seal_path {
    size_t count;
    X509 *certificate[OC_BUNDLE_MAX_CERTIFICATES];
};

/* On success, also return the checked leaf-to-root path, borrowed from bundle.
 * The optional path is empty on failure. All outputs must be separate from inputs. */
int oc_check_seal_certificate_path(const struct oc_certificate_bundle *bundle,
                                   time_t verification_time,
                                   const unsigned char *expected, size_t expected_length,
                                   unsigned char output[OC_SEAL_FINGERPRINT_BYTES],
                                   struct oc_seal_path *path);

#endif
