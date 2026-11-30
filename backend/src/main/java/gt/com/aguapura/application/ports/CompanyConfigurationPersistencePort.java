package gt.com.aguapura.application.ports;

import java.util.Optional;
import java.util.UUID;

public interface CompanyConfigurationPersistencePort {
    Optional<CompanyData> find();
    CompanyData save(CompanyData data);

    record CompanyData(UUID id, String commercialName, String legalName, String taxId, String address,
                       String phone, String whatsapp, String email, String currencyCode, String timezone,
                       String receiptPrefix, long nextReceiptNumber, UUID logoFileId, String documentLegend, long version,
                       boolean allowSellerHousePhotoRegistration) {
        public CompanyData(UUID id, String commercialName, String legalName, String taxId, String address,
                           String phone, String whatsapp, String email, String currencyCode, String timezone,
                           String receiptPrefix, long nextReceiptNumber, UUID logoFileId, String documentLegend, long version) {
            this(id, commercialName, legalName, taxId, address, phone, whatsapp, email, currencyCode, timezone,
                    receiptPrefix, nextReceiptNumber, logoFileId, documentLegend, version, false);
        }
    }
}
