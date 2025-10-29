import { LightningElement, api, wire } from 'lwc'
import { loadScript } from 'lightning/platformResourceLoader'
import { fireEvent, registerListener, unregisterAllListeners } from 'c/pubsub'
import { CurrentPageReference } from 'lightning/navigation'
import saveDocument from '@salesforce/apex/CompdfController.saveDocument'
import getUser from '@salesforce/apex/CompdfController.getUser'
import { ShowToastEvent } from 'lightning/platformShowToastEvent'
import BOOT from '@salesforce/resourceUrl/compdf_boot'

export default class CompdfViewer extends LightningElement {
  @api licenseKey = 'YOUR_LICENSE_KEY'
  @api pdfUrl = ''
  @api contentDocumentId = ''
  @api contentVersionId = ''
  @api height = '70vh'
  @api assetBase = 'https://static.compdf.com/compdf-webviewer@2.8.2' // optional override for all assets
  accessToken = 'YOUR_ACCESS_TOKEN'
  _booted = false
  @wire(CurrentPageReference) pageRef

  async connectedCallback() {
    window.localStorage.setItem('accessToken', this.accessToken)

    registerListener('fileSelected', this.handleFileSelected, this)
    window.addEventListener('message', this.handleReceiveMessage.bind(this), false)
  }

  disconnectedCallback() {
    unregisterAllListeners(this)
    window.removeEventListener('message', this.handleReceiveMessage)
  }

  renderedCallback() {
    if (this._booted) return
    this._booted = true
    const entryGlobal = this.assetBase + '/webviewer.global.js'

    Promise.all([loadScript(this, entryGlobal)])
      .then(() => this.initViewer())
      .catch((e) => console.error('ComPDF JS load error:', e))
  }

  resolvePdfUrl() {
    if (this.pdfUrl) return this.pdfUrl
    if (this.contentVersionId) {
      return `/sfc/servlet.shepherd/version/download/${this.contentVersionId}`
    }
    if (this.contentDocumentId) {
      return `/sfc/servlet.shepherd/document/download/${this.contentDocumentId}`
    }
    return 'https://static.compdf.com/developer_guide_web.pdf'
  }

  async initViewer() {
    const container = this.template.querySelector('.pdf_viewer')
    if (!container) {
      this._booted = false
      return
    }

    this.height && (container.style.height = this.height)
    const pdfUrl = this.resolvePdfUrl()

    if (!window.WebAssembly || !WebAssembly.instantiateStreaming) {
      window.WebAssembly = window.WebAssembly || {}
      WebAssembly.instantiateStreaming = async (resp, imports) => {
        WebAssembly.instantiate(await (await resp).arrayBuffer(), imports)
      }
    }

    // Global ComPDFKitViewer.
    window.ComPDFKitViewer?.init({
      pdfUrl,
      license: this.licenseKey,
      path: this.assetBase, // base folder for wasm + worker
      config: window.location.origin + BOOT + '/config.js'
    }, container)

    container.addEventListener('ready', () => {
      this.iframeWindow = container.querySelector('iframe').contentWindow
      this.setWebviewerUser()
    })
  }

  async handleReceiveMessage(event) {
    if (event.isTrusted && typeof event.data === 'object') {
      switch (event.data.type) {
        case 'SAVE_DOCUMENT':
          this.showNotification('Saving', 'Your file is being saved. Please wait...', 'info')

          const fileSize = event.data.payload.blobData.size
          const maxFileSize = 6 * 1024 * 1024 // 6MB

          try {
            if (fileSize > maxFileSize) {
              const response = await this.uploadDocument(event.data.payload.blobData, event.data.payload.fileName, event.data.payload.cdId)
              this.showNotification('Saved Successfully', 'Your file has been saved successfully.', 'success')
              fireEvent(this.pageRef, 'refreshOnSave', response)
            } else {
              const base64Data = await blobToBase64(event.data.payload.blobData)
              await this.saveDocumentWithBase64(base64Data, event.data.payload)
            }
          } catch (error) {
            console.error(error)
            this.showNotification('Save Failed', 'Your file could not be saved. Please try again.', 'error')
          }
          break
        default:
          break
      }
    }
  }

  showNotification(title, message, variant) {
    const evt = new ShowToastEvent({
      title,
      message,
      variant
    })
    this.dispatchEvent(evt)
  }

  handleFileSelected(data) {
    this.iframeWindow.postMessage({ type: 'OPEN_DOCUMENT', ...data }, '*')
  }

  setWebviewerUser() {
    getUser().then(user => {
      this.iframeWindow.postMessage({ type: 'SET_USER', name: user }, '*')
    })
  }

  // Save a samll document through Apex controller.
  async saveDocumentWithBase64(base64Data, payload) {
    try {
      const response = await saveDocument({
        base64Data,
        pathOnClient: payload.pathOnClient,
        fileName: payload.fileName,
        cdId: payload.cdId || this.contentDocumentId,
        recordId: this.recordId || ''
      })
      this.showNotification('Saved Successfully', 'Your file has been saved successfully.', 'success')
      fireEvent(this.pageRef, 'refreshOnSave', response)
    } catch (error) {
      console.error(error)
      this.showNotification('Save Failed', 'Your file could not be saved. Please try again.', 'error')
    }
  }

  // Upload large document through REST API.
  async uploadDocument(fileBlob, fileName, contentDocumentId) {
    const entityJson = JSON.stringify({
      Title: fileName,
      PathOnClient: fileName,
      ...(contentDocumentId ? { ContentDocumentId: contentDocumentId } : {})
    })

    const baseUrl = window.location.origin.replace('.lightning.force.com', '.my.salesforce.com')
    const url = `${baseUrl}/services/data/v65.0/sobjects/ContentVersion`

    const boundary = '----' + Math.random().toString(36)
    const textPart = `--${boundary}\r\n` +
      'Content-Disposition: form-data; name="entity_content"\r\n' +
      'Content-Type: application/json\r\n' +
      '\r\n' +
      entityJson + '\r\n'

    const filePartHeader = `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="VersionData"; filename="${fileName}"\r\n` +
      'Content-Type: application/octet-stream\r\n' +
      '\r\n'

    const footer = `\r\n--${boundary}--`

    const bodyBlob = new Blob([
      new Blob([textPart], { type: 'text/plain' }),
      new Blob([filePartHeader], { type: 'text/plain' }),
      fileBlob, // Origin blob
      new Blob([footer], { type: 'text/plain' })
    ], { type: `multipart/form-data; boundary=${boundary}` })

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + this.accessToken },
      body: bodyBlob
    })

    if (!response.ok) {
      const err = await response.json()
      throw new Error(err[0]?.message || response.statusText)
    }

    const result = await response.json()

    if (!contentDocumentId) {
      const queryUrl = `${baseUrl}/services/data/v65.0/query?q=SELECT+ContentDocumentId+FROM+ContentVersion+WHERE+Id='${result.id}'`
      const queryResp = await fetch(queryUrl, { headers: { Authorization: 'Bearer ' + this.accessToken } })
      const queryJson = await queryResp.json()
      contentDocumentId = queryJson.records[0].ContentDocumentId
    }

    return contentDocumentId
  }
}

async function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result
      const base64 = 'base64,'
      const content = result.indexOf(base64) + base64.length
      const fileContents = result.substring(content)
      resolve(fileContents)
    }
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}