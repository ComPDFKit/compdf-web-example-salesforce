import { api } from 'lwc'
import LightningModal from 'lightning/modal'

export default class AttachmentsModal extends LightningModal {
  @api attachments = []
  @api noData

  viewButton(event) {
    const index = event.target.dataset.index
    const fileItem = this.attachments[index]
    this.close(fileItem.Id)
  }
}
