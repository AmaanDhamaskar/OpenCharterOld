#ifndef OPENCHARTER_CMS_QUALIFICATION_H
#define OPENCHARTER_CMS_QUALIFICATION_H

#include "certificate-policy.h"

#define OC_PDF_SEAL_DIGEST_BYTES 32
/* Keep in sync with PDF_SEAL_DER_CAPACITY in src/pdf/seal-reservation.ts. */
#define OC_PDF_SEAL_DER_CAPACITY 32768

enum oc_pdf_seal_profile {
    OC_PDF_SEAL_V1 = 1
};

struct oc_detached_seal {
    size_t length;
    unsigned char der[OC_PDF_SEAL_DER_CAPACITY];
};

/*
 * Internal qualification only. Use a bundle from oc_inspect_bundle in the
 * same isolated process, an independent leaf pin and the precomputed
 * covered-byte digest. All inputs are borrowed and must not alias output.
 * Return 1 with complete DER, or 0 and clear output. Clear successful output
 * after use because the signed attributes contain the content digest.
 */
int oc_qualify_detached_seal(const struct oc_certificate_bundle *bundle,
                             time_t verification_time, enum oc_pdf_seal_profile profile,
                             const unsigned char *pin, size_t pin_length,
                             const unsigned char *digest, size_t digest_length,
                             struct oc_detached_seal *output);

#endif
