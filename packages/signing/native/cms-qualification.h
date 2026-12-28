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

/*
 * Authenticate the exact protected bundle and qualify it at the independent
 * evaluation time and leaf pin. All inputs are borrowed and must not alias the
 * output. Return 1 with only the lifetime DER bound, or 0 and zero the bound.
 * Use inside the same isolated qualification boundary as oc_inspect_bundle.
 */
int oc_qualify_seal_capacity(const unsigned char *data, size_t length,
                             const char *password, size_t password_length,
                             time_t evaluation_time, enum oc_pdf_seal_profile profile,
                             const unsigned char *pin, size_t pin_length,
                             size_t *upper_bound);

/* Same capacity qualification for one already inspected snapshot. The
 * optional ordered path is borrowed from that bundle and empty on failure. */
int oc_qualify_inspected_seal_capacity(const struct oc_certificate_bundle *bundle,
                                       time_t evaluation_time, enum oc_pdf_seal_profile profile,
                                       const unsigned char *pin, size_t pin_length,
                                       size_t *upper_bound, struct oc_seal_path *path);

#endif
