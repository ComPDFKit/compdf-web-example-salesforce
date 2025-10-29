import { LightningElement, track, api, wire } from 'lwc'
import { ShowToastEvent } from 'lightning/platformShowToastEvent'
import { CurrentPageReference } from 'lightning/navigation'
import { fireEvent, registerListener, unregisterAllListeners } from 'c/pubsub'
import getFileById from '@salesforce/apex/CompdfController.getFileById'
import getAttachments from '@salesforce/apex/CompdfController.getAttachments'
import AttachmentsModal from 'c/attachmentsModal'

export default class CompdfFilePicker extends LightningElement {
  @api recordId
  @track fileName
  @track attachments = []
  @track noData = true
  @wire(CurrentPageReference) pageRef
  isLoading = false
  accessToken = ''

  connectedCallback() {
    this.accessToken = window.localStorage.getItem('accessToken')

    registerListener('refreshOnSave', this.getFileList, this)
  }

  disconnectedCallback() {
    unregisterAllListeners(this)
  }

  renderedCallback() {
    this.getFileList()
  }

  // Handle the uploaded file and open it in the pdf viewer.
  async handleFile(event) {
    const file = event.dataTransfer?.files[0] || event.target?.files[0]
    if (!file) return
    this.file = file
    this.fileName = file.name

    if (file.type !== 'application/pdf') {
      this.showNotification('Error', 'Only PDF files are supported for upload.', 'error')
      return
    }

    fireEvent(this.pageRef, 'fileSelected', { file })
  }

  handleDragover(event) {
    event.stopPropagation()
    event.preventDefault()
  }
  handleDrop(event) {
    event.stopPropagation()
    event.preventDefault()
    this.handleFile(event)
  }
  handleClick() {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = false
    input.accept = '.pdf'
    input.style.display = 'none'

    input.addEventListener('change', (event) => {
      this.handleFile(event)
    })

    document.body.appendChild(input)
    input.click()
    document.body.removeChild(input)
  }

  // Open file picker modal and handle selection.
  async handleOpenModal() {
    const result = await AttachmentsModal.open({
      attachments: this.attachments,
      noData: this.noData
    })
    if (result) {
      this.handleSelectionChange(result)
    }
  }

  // Get Salesforce file list.
  getFileList() {
    getAttachments({ recordId: this.recordId }).then((data) => {
      this.attachments = [...data]
      this.noData = !data?.length
    })
  }

  // Get selected file content by Id and open it in the pdf viewer.
  handleSelectionChange(id) {
    this.isLoading = true

    getFileById({ cdId: id })
      .then(result => {
        if (!result.body) { // Large file did not return base64 data.
          this.getFileDataByApi(result)
        } else {
          fireEvent(this.pageRef, 'fileSelected', {
            file: base64ToBlob(result.body, 'application/pdf'),
            cv: result.cv,
          })
          this.isLoading = false
        }
      })
      .catch(error => {
        this.isLoading = false
        console.error(error)
        this.showNotification('Error', error.body?.message, 'error')
      })
  }

  // Retrieve large file data through RestAPI.
  getFileDataByApi({ cv }) {
    const baseUrl = window.location.origin.replace('.lightning.force.com', '.my.salesforce.com')
    const url = `${baseUrl}/services/data/v65.0/sobjects/ContentVersion/${cv.Id}/VersionData`

    fetch(url, { headers: { 'Authorization': 'Bearer ' + this.accessToken } })
    .then(response => response.blob())
    .then(blobData => {
      fireEvent(this.pageRef, 'fileSelected', {
        file: blobData,
        cv,
      })
      this.isLoading = false
    })
    .catch(error => {
      this.isLoading = false
      console.error(error)
      this.showNotification('Error', error.body?.message, 'error')
    })
  }

  // Show custom toast notification.
  showNotification(title, message, variant) {
    const evt = new ShowToastEvent({
      title: title,
      message: message,
      variant: variant
    })
    this.dispatchEvent(evt)
  }
}

function base64ToBlob(base64Data, mimeType) {
  const byteCharacters = window.atob(base64Data)
  const byteArrays = []
  for (let offset = 0; offset < byteCharacters.length; offset++) {
    byteArrays.push(byteCharacters.charCodeAt(offset))
  }
  const byteArray = new Uint8Array(byteArrays)
  return new Blob([byteArray], { type: mimeType })
}