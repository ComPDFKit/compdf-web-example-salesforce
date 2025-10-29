public with sharing class CompdfController {

    /** 
     * Retrieve current user information.
     * @return {string} - User name.
     */
    @AuraEnabled(Cacheable=true)
    public static String getUser() {
        try {
            User currentUser = [SELECT FirstName, LastName FROM User WHERE Username = :UserInfo.getUsername() LIMIT 1];
            return currentUser.FirstName + ' ' + currentUser.LastName;
        } catch (Exception e) {
            throw new AuraHandledException(e.getMessage());
        }
    }

    /**
     * Retrieve file data.
     * @param {string} cdId - ContentDocument id.
     * @return {ContentVersionWrapper}
     */
    @AuraEnabled
    public static ContentVersionWrapper getFileById(String cdId) {
        try {
            ContentVersion cv = [
                SELECT Id, Title, FileExtension, VersionData, IsMajorVersion, ContentSize, ContentDocumentId, PathOnClient
                FROM ContentVersion
                WHERE ContentDocumentId = :cdId
                AND IsLatest = true
                LIMIT 1
            ];

            if(cv.FileExtension.toLowerCase() != 'pdf') {
                throw new AuraHandledException('File type not supported: ' + cv.FileExtension);
            }

            // Only perform base64 encoding on small files.
            Boolean encode = (cv.ContentSize != null && cv.ContentSize < 6 * 1024 * 1024); // 6MB threshold
            return new ContentVersionWrapper(cv, encode);

        } catch (Exception e) {
            throw new AuraHandledException(e.getMessage());
        }
    }

    /**
     * Save the file to Salesforce.
     * @param {string} base64Data - Base64 encoded data of the file.
     * @param {string} [cdId] - ContentDocument id.
     * @param {string} pathOnClient - Path on client.
     * @param {string} fileName - File name.
     * @param {string} [recordId] - Record id.
     * @return {string} - ContentVersion id.
     */
    @AuraEnabled
    public static String saveDocument(String base64Data, String cdId, String pathOnClient, String fileName, String recordId) {
        ContentVersion newCv = new ContentVersion();

        try {
            if (String.isNotBlank(cdId)) {
                // Update existing files (create new version).
                newCv.ContentDocumentId = cdId;
                newCv.PathOnClient = pathOnClient;
                newCv.VersionData = EncodingUtil.base64Decode(base64Data);
                insert newCv; // Insert new version
                return newCv.Id;
            } else {
                // Save new file.
                newCv.Title = fileName;
                newCv.PathOnClient = fileName;
                newCv.VersionData = EncodingUtil.base64Decode(base64Data);
                newCv.contentLocation = 'S';
                insert newCv;

                // If there is a recordId, create ContentDocumentLink.
                if(String.isNotBlank(recordId)) {
                    ContentDocumentLink link = new ContentDocumentLink(
                        LinkedEntityId = recordId,
                        ContentDocumentId = [
                            SELECT ContentDocumentId
                            FROM ContentVersion
                            WHERE Id = :newCv.Id
                            LIMIT 1
                        ].ContentDocumentId,
                        ShareType = 'V' // Viewer permission.
                    );
                    insert link;
                }

                return newCv.Id;
            }
        } catch (Exception e) {
            throw new AuraHandledException(e.getMessage());
        }
    }

    /**
     * Retrieve attachments for the specified record.
     * @param {string} [recordId] - Record id.
     * @return {List<ContentDocument>}
     */
    @AuraEnabled
    public static List<ContentDocument> getAttachments(String recordId) {
        try {
            List<ContentDocument> result = new List<ContentDocument>();
            List<ContentDocument> cds;

            if (String.isBlank(recordId)) {
                cds = [
                    SELECT Id, Title, FileExtension
                    FROM ContentDocument
                ];
            } else {
                // Retrieve the ContentDocumentId associated with the record.
                List<ContentDocumentLink> links = [
                    SELECT ContentDocumentId
                    FROM ContentDocumentLink
                    WHERE LinkedEntityId = :recordId
                ];
                
                if (links.isEmpty()) return result;

                Set<Id> docIds = new Set<Id>();
                for(ContentDocumentLink l : links) docIds.add(l.ContentDocumentId);

                cds = [
                    SELECT Id, Title, FileExtension
                    FROM ContentDocument
                    WHERE Id IN :docIds
                ];
            }

            for(ContentDocument cd : cds) {
                if(cd.FileExtension.toLowerCase() == 'pdf') {
                    result.add(cd);
                }
            }

            return result;

        } catch (Exception e) {
            throw new AuraHandledException(e.getMessage());
        }
    }

    /**
     * ContentVersion Packaging Class.
     */
    public class ContentVersionWrapper {
        @AuraEnabled public String name {get; set;}
        @AuraEnabled public String body {get; set;}
        @AuraEnabled public ContentVersion cv;

        public ContentVersionWrapper(ContentVersion cv, Boolean encode) {
            this.cv = cv;
            this.name = cv.Title + '.' + cv.FileExtension;
            if (encode) {
                this.body = EncodingUtil.base64Encode(cv.VersionData);
            }
        }
    }
}
